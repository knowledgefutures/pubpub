import type { ParsedConverterRequest } from './protocol';

import { promises as fs } from 'fs';
import path from 'path';

import { ConversionError, limits, mediaDirectory } from './protocol';
import { runTool, type ToolResult } from './run';

type Request<Op extends ParsedConverterRequest['op']> = Extract<ParsedConverterRequest, { op: Op }>;

export type OutputFile = { name: string; path: string };
export type OperationResult = { result: Record<string, unknown>; files: OutputFile[] };

const pandocHeap = '-M1500m';
const formatsWithMedia = ['odt', 'docx+citations', 'epub'];
const mediaExtensions = new Set([
	'png',
	'jpg',
	'jpeg',
	'gif',
	'webp',
	'bmp',
	'tif',
	'tiff',
	'pdf',
	'emf',
	'wmf',
]);

const fail = (result: Exclude<ToolResult, { ok: true }>): never => {
	if (result.reason === 'timed_out') {
		throw new ConversionError('timed_out');
	}
	if (result.reason === 'too_large') {
		throw new ConversionError('too_large');
	}
	throw new ConversionError('conversion_failed');
};

const stdoutOf = (result: ToolResult) => (result.ok ? result.stdout : fail(result));

const parseJson = (buffer: Buffer) => {
	try {
		return JSON.parse(buffer.toString('utf8'));
	} catch {
		throw new ConversionError('conversion_failed');
	}
};

const pandoc = (dir: string, args: string[], options: { timeoutMs: number; stdin?: string }) =>
	runTool('pandoc', ['+RTS', pandocHeap, '-RTS', '--sandbox', ...args], {
		cwd: dir,
		label: `pandoc ${args.slice(0, 4).join(' ')}`,
		...options,
	});

const listFiles = async (dir: string): Promise<string[]> => {
	const entries = await fs.readdir(dir, { withFileTypes: true });
	const nested = await Promise.all(
		entries.map(async (entry) => {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				return listFiles(full);
			}
			return entry.isFile() ? [full] : [];
		}),
	);
	return nested.flat();
};

const decode = (url: string) => {
	try {
		return decodeURIComponent(url);
	} catch {
		return url;
	}
};

/** Points every pandoc Image at a renamed media file, or leaves it for the importer to report. */
const rewriteImageTargets = (node: unknown, renamed: Map<string, string>) => {
	if (Array.isArray(node)) {
		node.forEach((child) => rewriteImageTargets(child, renamed));
		return;
	}
	if (!node || typeof node !== 'object') {
		return;
	}
	const record = node as { t?: unknown; c?: unknown };
	if (record.t === 'Image' && Array.isArray(record.c) && Array.isArray(record.c[2])) {
		const target = record.c[2] as unknown[];
		if (typeof target[0] === 'string') {
			const next = renamed.get(target[0]) ?? renamed.get(decode(target[0]));
			if (next) {
				target[0] = next;
			}
		}
	}
	Object.values(record).forEach((child) => rewriteImageTargets(child, renamed));
};

/** Extracted media under fixed names and known image extensions, within the caps. */
const collectMedia = async (dir: string, ast: unknown) => {
	const mediaRoot = path.join(dir, mediaDirectory);
	const exists = await fs.stat(mediaRoot).then(
		(stat) => stat.isDirectory(),
		() => false,
	);
	if (!exists) {
		return [];
	}
	const renamed = new Map<string, string>();
	const files: OutputFile[] = [];
	let totalBytes = 0;
	for (const full of await listFiles(mediaRoot)) {
		const extension = path.extname(full).slice(1).toLowerCase();
		if (!mediaExtensions.has(extension)) {
			continue;
		}
		// biome-ignore lint/performance/noAwaitInLoops: sizes are summed in order
		const { size } = await fs.stat(full);
		totalBytes += size;
		if (files.length >= limits.mediaFiles || totalBytes > limits.mediaBytes) {
			throw new ConversionError('too_large');
		}
		const name = `${mediaDirectory}/${files.length}.${extension}`;
		renamed.set(path.relative(dir, full).split(path.sep).join('/'), name);
		files.push({ name, path: full });
	}
	rewriteImageTargets(ast, renamed);
	return files;
};

const writeMetadata = async (dir: string, metadata: Request<'document'>['metadata']) => {
	if (!metadata || Object.keys(metadata).length === 0) {
		return [];
	}
	await fs.writeFile(path.join(dir, 'metadata.json'), JSON.stringify(metadata));
	return ['--metadata-file=metadata.json'];
};

const document = async (request: Request<'document'>, dir: string): Promise<OperationResult> => {
	const { format, preambles, supplements, metadata, references } = request;
	const inputs = [...preambles, request.document, ...supplements];
	const extractMedia = formatsWithMedia.includes(format);
	const args = [
		'-f',
		format,
		'-t',
		'json',
		...(await writeMetadata(dir, metadata)),
		...(extractMedia ? [`--extract-media=${mediaDirectory}`] : []),
		...inputs,
	];
	const ast = parseJson(stdoutOf(await pandoc(dir, args, { timeoutMs: 3 * 60 * 1000 })));
	const files = extractMedia ? await collectMedia(dir, ast) : [];
	const result: Record<string, unknown> = { ast };
	if (references) {
		const csl = await pandoc(dir, ['-f', 'docx+citations', '-t', 'csljson', request.document], {
			timeoutMs: 60 * 1000,
		});
		result.references = csl.ok ? parseJson(csl.stdout) : [];
	}
	return { result, files };
};

const bibliography = async (
	request: Request<'bibliography'>,
	dir: string,
): Promise<OperationResult> => {
	const args = ['-f', request.format, '-t', 'csljson', request.file];
	const references = parseJson(stdoutOf(await pandoc(dir, args, { timeoutMs: 60 * 1000 })));
	return { result: { references }, files: [] };
};

const maxImageSide = 4000;
const pdfPoints =
	/^Page\s+1\s+(?:MediaBox|CropBox):\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/gm;

/** 300 dpi, or less when that would make the first page wider or taller than 4000 pixels. */
const pdfResolution = async (dir: string, file: string) => {
	const info = await runTool('pdfinfo', ['-box', '-f', '1', '-l', '1', file], {
		cwd: dir,
		timeoutMs: 20 * 1000,
		maxStdoutBytes: 64 * 1024,
		maxMemoryBytes: 512 * 1024 * 1024,
	});
	const text = stdoutOf(info).toString('utf8');
	let largestSide = 0;
	for (const match of text.matchAll(pdfPoints)) {
		const [x1, y1, x2, y2] = match.slice(1).map(Number);
		largestSide = Math.max(largestSide, Math.abs(x2 - x1), Math.abs(y2 - y1));
	}
	if (!(largestSide > 0)) {
		throw new ConversionError('conversion_failed');
	}
	return Math.max(1, Math.min(300, Math.floor((maxImageSide * 72) / largestSide)));
};

const image = async (request: Request<'image'>, dir: string): Promise<OperationResult> => {
	const output = 'converted.png';
	if (request.from === 'pdf') {
		const dpi = String(await pdfResolution(dir, request.file));
		const args = [
			'-png',
			'-singlefile',
			'-f',
			'1',
			'-l',
			'1',
			'-r',
			dpi,
			request.file,
			'converted',
		];
		stdoutOf(
			await runTool('pdftoppm', args, {
				cwd: dir,
				timeoutMs: 60 * 1000,
				maxMemoryBytes: 1024 * 1024 * 1024,
			}),
		);
	} else {
		const args = [
			...['-limit', 'memory', '256MiB', '-limit', 'map', '512MiB', '-limit', 'disk', '1GiB'],
			...['-limit', 'area', '128MP', '-limit', 'width', '16KP', '-limit', 'height', '16KP'],
			...['-limit', 'time', '60', '-quiet'],
			`tiff:${request.file}[0]`,
			`png:${output}`,
		];
		stdoutOf(
			await runTool('convert', args, {
				cwd: dir,
				timeoutMs: 90 * 1000,
				maxMemoryBytes: 1024 * 1024 * 1024,
			}),
		);
	}
	const converted = path.join(dir, output);
	await fs.stat(converted).catch(() => {
		throw new ConversionError('conversion_failed');
	});
	return { result: { file: output }, files: [{ name: output, path: converted }] };
};

const fragmentFormats = {
	htmlToJson: ['html', 'json'],
	jsonToHtml: ['json', 'html'],
	jsonToPlain: ['json', 'plain'],
} as const;

const fragments = async (request: Request<'fragments'>, dir: string): Promise<OperationResult> => {
	const results: (string | null)[] = [];
	for (const { conversion, input } of request.items) {
		const [from, to] = fragmentFormats[conversion];
		// biome-ignore lint/performance/noAwaitInLoops: one pandoc at a time per request
		const converted = await pandoc(dir, ['-f', from, '-t', to, '--quiet', '--wrap=none'], {
			timeoutMs: 20 * 1000,
			stdin: input,
		});
		results.push(converted.ok ? converted.stdout.toString('utf8') : null);
	}
	return { result: { results }, files: [] };
};

export const runOperation = (request: ParsedConverterRequest, dir: string) => {
	switch (request.op) {
		case 'document':
			return document(request, dir);
		case 'bibliography':
			return bibliography(request, dir);
		case 'image':
			return image(request, dir);
		default:
			return fragments(request, dir);
	}
};
