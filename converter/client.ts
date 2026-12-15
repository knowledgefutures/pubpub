import type { AddressInfo } from 'net';

import type { PandocFormat } from 'utils/import/formats';

import { promises as fs, openAsBlob } from 'fs';
import path from 'path';

import { env } from 'server/env';

import {
	type BibliographyFormat,
	ConversionError,
	type ConverterRequest,
	type ConverterResult,
	converterResultSchemas,
	type ExportMetadata,
	type ExportTarget,
	type FragmentConversion,
	type ImportMetadata,
	isConversionErrorCode,
	limits,
	mediaNamePattern,
} from './protocol';

export { ConversionError } from './protocol';

type InputFile = { name: string; path: string };

let localConverter: Promise<string> | null = null;

/** Development and tests run the converter in this process. */
const startLocalConverter = async () => {
	const { createConverterServer } = await import('./server');
	const server = createConverterServer();
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	server.unref();
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

const converterUrl = () => {
	if (env.CONVERTER_URL) {
		return Promise.resolve(env.CONVERTER_URL);
	}
	if (env.NODE_ENV === 'production') {
		return Promise.resolve('http://converter:8080');
	}
	localConverter = localConverter ?? startLocalConverter();
	return localConverter;
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const maxInFlight = 4;
let inFlight = 0;
const queued: Array<() => void> = [];

/** At most `maxInFlight` requests from this process at a time. */
const withSlot = async <T>(fn: () => Promise<T>) => {
	if (inFlight >= maxInFlight) {
		await new Promise<void>((resolve) => queued.push(resolve));
	} else {
		inFlight += 1;
	}
	try {
		return await fn();
	} finally {
		const next = queued.shift();
		if (next) {
			next();
		} else {
			inFlight -= 1;
		}
	}
};

const send = async (request: ConverterRequest, files: InputFile[], timeoutMs: number) => {
	const form = new FormData();
	form.set('request', JSON.stringify(request));
	for (const file of files) {
		// biome-ignore lint/performance/noAwaitInLoops: files are added in order
		form.append('file', await openAsBlob(file.path), file.name);
	}
	try {
		return await fetch(`${await converterUrl()}/convert`, {
			method: 'POST',
			body: form,
			headers: env.CONVERTER_ACCESS_KEY
				? { authorization: `Bearer ${env.CONVERTER_ACCESS_KEY}` }
				: undefined,
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (err) {
		throw new ConversionError(
			(err as Error)?.name === 'TimeoutError' ? 'timed_out' : 'unavailable',
		);
	}
};

const call = async <Op extends ConverterRequest['op']>(
	request: Extract<ConverterRequest, { op: Op }>,
	files: InputFile[],
	timeoutMs: number,
) => {
	const response = await withSlot(async () => {
		let sent = await send(request, files, timeoutMs);
		for (let attempt = 1; sent.status === 503 && attempt <= 3; attempt++) {
			// biome-ignore lint/performance/noAwaitInLoops: retries wait their turn
			await sent.body?.cancel();
			await wait(2000 * attempt);
			sent = await send(request, files, timeoutMs);
		}
		return sent;
	});
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw new ConversionError(
			isConversionErrorCode(body?.error) ? body.error : 'conversion_failed',
		);
	}
	try {
		const form = await response.formData();
		const schema = converterResultSchemas[request.op];
		const result = schema.parse(JSON.parse(String(form.get('result')))) as ConverterResult<Op>;
		const outputs = form
			.getAll('file')
			.filter((entry): entry is File => typeof entry !== 'string');
		return { result, outputs };
	} catch {
		throw new ConversionError('conversion_failed');
	}
};

const inputName = (index: number, filePath: string) => {
	const extension = path.extname(filePath).slice(1).toLowerCase();
	return /^[a-z0-9]{1,10}$/.test(extension) ? `${index}.${extension}` : String(index);
};

/** Converts a document to a pandoc AST. Extracted media are written under `outputDir`. */
export const convertDocument = async ({
	format,
	document,
	preambles = [],
	supplements = [],
	metadata,
	references = false,
	outputDir,
}: {
	format: PandocFormat;
	document: string;
	preambles?: string[];
	supplements?: string[];
	metadata?: ImportMetadata;
	references?: boolean;
	outputDir: string;
}) => {
	const files = [document, ...preambles, ...supplements].map((filePath, index) => ({
		name: inputName(index, filePath),
		path: filePath,
	}));
	const [documentFile, ...rest] = files;
	const { result, outputs } = await call(
		{
			op: 'document',
			format,
			document: documentFile.name,
			preambles: rest.slice(0, preambles.length).map((f) => f.name),
			supplements: rest.slice(preambles.length).map((f) => f.name),
			metadata,
			references,
		},
		files,
		5 * 60 * 1000,
	);
	const media: { name: string; path: string }[] = [];
	for (const output of outputs) {
		if (!mediaNamePattern.test(output.name)) {
			throw new ConversionError('conversion_failed');
		}
		const target = path.join(outputDir, output.name);
		// biome-ignore lint/performance/noAwaitInLoops: written one at a time
		await fs.mkdir(path.dirname(target), { recursive: true });
		await fs.writeFile(target, Buffer.from(await output.arrayBuffer()));
		media.push({ name: output.name, path: target });
	}
	return { ast: result.ast, references: result.references, media };
};

/** Reads a bibliography file into CSL JSON items. */
export const convertBibliography = async (filePath: string, format: BibliographyFormat) => {
	const { result } = await call(
		{ op: 'bibliography', format, file: inputName(0, filePath) },
		[{ name: inputName(0, filePath), path: filePath }],
		2 * 60 * 1000,
	);
	return result.references;
};

/** Renders the first page of a PDF, or the first frame of a TIFF, as a PNG next to the input. */
export const convertImage = async (filePath: string, from: 'pdf' | 'tiff') => {
	const name = from === 'pdf' ? 'input.pdf' : 'input.tiff';
	const { outputs } = await call(
		{ op: 'image', from, file: name },
		[{ name, path: filePath }],
		2 * 60 * 1000,
	);
	const png = outputs[0];
	if (!png) {
		throw new ConversionError('conversion_failed');
	}
	const target = `${filePath}.converted.png`;
	await fs.writeFile(target, Buffer.from(await png.arrayBuffer()));
	return target;
};

const fragmentRequestBytes = 16 * 1024 * 1024;

/** Converts HTML and pandoc JSON fragments; a fragment that fails comes back as null. */
export const convertFragments = async (
	items: { conversion: FragmentConversion; input: string }[],
) => {
	const results: (string | null)[] = new Array(items.length).fill(null);
	const batches: number[][] = [];
	let batch: number[] = [];
	let batchBytes = 0;
	items.forEach((item, index) => {
		const bytes = Buffer.byteLength(item.input);
		if (bytes > limits.fragmentBytes) {
			return;
		}
		if (batch.length >= limits.fragments || batchBytes + bytes > fragmentRequestBytes) {
			batches.push(batch);
			batch = [];
			batchBytes = 0;
		}
		batch.push(index);
		batchBytes += bytes;
	});
	if (batch.length) {
		batches.push(batch);
	}
	for (const indexes of batches) {
		// biome-ignore lint/performance/noAwaitInLoops: one batch at a time
		const { result } = await call(
			{ op: 'fragments', items: indexes.map((index) => items[index]) },
			[],
			5 * 60 * 1000,
		);
		if (result.results.length !== indexes.length) {
			throw new ConversionError('conversion_failed');
		}
		indexes.forEach((index, position) => {
			results[index] = result.results[position];
		});
	}
	return results;
};

/** Exports a pandoc document. Image targets that name a media file are embedded from it. */
export const convertExport = async ({
	target,
	document,
	references,
	media,
	metadata,
	citationStyle,
	workDir,
}: {
	target: ExportTarget;
	document: object;
	references: object[];
	media: InputFile[];
	metadata: ExportMetadata;
	citationStyle: string;
	workDir: string;
}) => {
	const documentPath = path.join(workDir, 'document.json');
	const referencesPath = path.join(workDir, 'references.json');
	await fs.writeFile(documentPath, JSON.stringify(document));
	await fs.writeFile(referencesPath, JSON.stringify(references));
	const { outputs } = await call(
		{
			op: 'export',
			target,
			document: 'document.json',
			references: 'references.json',
			media: media.map((file) => file.name),
			metadata,
			citationStyle,
		},
		[
			{ name: 'document.json', path: documentPath },
			{ name: 'references.json', path: referencesPath },
			...media,
		],
		6 * 60 * 1000,
	);
	const output = outputs[0];
	if (!output) {
		throw new ConversionError('conversion_failed');
	}
	return Buffer.from(await output.arrayBuffer());
};
