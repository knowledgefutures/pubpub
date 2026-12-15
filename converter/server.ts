import type { OutputFile } from './operations';

import { createHash, timingSafeEqual } from 'crypto';
import { promises as fs, openAsBlob } from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';

import { runOperation } from './operations';
import {
	ConversionError,
	type ConversionErrorCode,
	converterRequestSchema,
	fileNamePattern,
	limits,
	type ParsedConverterRequest,
} from './protocol';

const isReservedName = (name: string) =>
	['metadata.json', 'converted.png'].includes(name) || /^(export[.-]|output\.)/.test(name);

const statusFor: Record<ConversionErrorCode, number> = {
	conversion_failed: 422,
	unsupported_format: 422,
	too_large: 413,
	timed_out: 422,
	busy: 503,
	bad_request: 400,
	unavailable: 503,
	wrong_file_type: 422,
};

class Semaphore {
	private waiting: Array<() => void> = [];
	private running = 0;

	constructor(
		private readonly max: number,
		private readonly maxWaiting: number,
	) {}

	tryAcquire(): Promise<void> | null {
		if (this.running < this.max) {
			this.running += 1;
			return Promise.resolve();
		}
		if (this.waiting.length >= this.maxWaiting) {
			return null;
		}
		return new Promise((resolve) => this.waiting.push(resolve));
	}

	release() {
		const next = this.waiting.shift();
		if (next) {
			next();
		} else {
			this.running -= 1;
		}
	}

	get stats() {
		return { running: this.running, waiting: this.waiting.length };
	}
}

const readBody = (req: http.IncomingMessage) =>
	new Promise<Buffer>((resolve, reject) => {
		const declared = Number(req.headers['content-length'] ?? 0);
		if (declared > limits.requestBytes) {
			reject(new ConversionError('too_large'));
			return;
		}
		if (req.destroyed) {
			reject(new ConversionError('bad_request'));
			return;
		}
		const chunks: Buffer[] = [];
		let size = 0;
		req.on('data', (chunk: Buffer) => {
			size += chunk.length;
			if (size > limits.requestBytes) {
				reject(new ConversionError('too_large'));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on('end', () => resolve(Buffer.concat(chunks)));
		req.on('error', () => reject(new ConversionError('bad_request')));
		req.on('close', () => {
			if (!req.complete) {
				reject(new ConversionError('bad_request'));
			}
		});
	});

type Upload = { name: string; data: Blob };

const parseRequest = async (req: http.IncomingMessage) => {
	const contentType = req.headers['content-type'] ?? '';
	if (!contentType.startsWith('multipart/form-data')) {
		throw new ConversionError('bad_request');
	}
	const body = await readBody(req);
	const form = await new Request('http://converter/convert', {
		method: 'POST',
		headers: { 'content-type': contentType },
		body: new Uint8Array(body.buffer as ArrayBuffer, body.byteOffset, body.byteLength),
	})
		.formData()
		.catch(() => {
			throw new ConversionError('bad_request');
		});
	const rawRequest = form.get('request');
	let request: ParsedConverterRequest;
	try {
		request = converterRequestSchema.parse(JSON.parse(String(rawRequest)));
	} catch {
		throw new ConversionError('bad_request');
	}
	const uploads: Upload[] = form.getAll('file').map((entry) => {
		if (typeof entry === 'string' || !fileNamePattern.test(entry.name)) {
			throw new ConversionError('bad_request');
		}
		if (isReservedName(entry.name)) {
			throw new ConversionError('bad_request');
		}
		return { name: entry.name, data: entry };
	});
	if (
		uploads.length > limits.files ||
		new Set(uploads.map((u) => u.name)).size !== uploads.length
	) {
		throw new ConversionError('bad_request');
	}
	return { request, uploads };
};

const namedFiles = (request: ParsedConverterRequest) => {
	switch (request.op) {
		case 'document':
			return [request.document, ...request.preambles, ...request.supplements];
		case 'bibliography':
		case 'image':
			return [request.file];
		case 'export':
			return [
				request.document,
				...(request.references ? [request.references] : []),
				...request.media,
			];
		default:
			return [];
	}
};

const sendJson = (res: http.ServerResponse, status: number, body: unknown) => {
	res.writeHead(status, { 'Content-Type': 'application/json' });
	res.end(JSON.stringify(body));
};

const sendResult = async (
	res: http.ServerResponse,
	result: Record<string, unknown>,
	files: OutputFile[],
) => {
	const form = new FormData();
	form.set('result', JSON.stringify(result));
	for (const file of files) {
		// biome-ignore lint/performance/noAwaitInLoops: files are added in order
		form.append('file', await openAsBlob(file.path), file.name);
	}
	const response = new Response(form);
	res.writeHead(200, { 'Content-Type': response.headers.get('content-type') as string });
	await new Promise<void>((resolve, reject) => {
		Readable.fromWeb(response.body as any)
			.on('error', reject)
			.pipe(res)
			.on('finish', resolve)
			.on('error', reject);
	});
};

/** Checks a bearer key against the SHA-256 the converter was given; no hash means no check. */
const accessCheck = (keySha256?: string) => {
	if (!keySha256) {
		return () => true;
	}
	if (!/^[0-9a-f]{64}$/i.test(keySha256)) {
		throw new Error('The converter access key hash must be 64 hex characters');
	}
	const expected = Buffer.from(keySha256, 'hex');
	return (req: http.IncomingMessage) => {
		const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
		const actual = createHash('sha256')
			.update(match?.[1] ?? '')
			.digest();
		return !!match && timingSafeEqual(actual, expected);
	};
};

export const createConverterServer = ({
	workRoot = os.tmpdir(),
	maxConcurrency = 2,
	maxWaiting = 20,
	accessKeySha256,
}: {
	workRoot?: string;
	maxConcurrency?: number;
	maxWaiting?: number;
	accessKeySha256?: string;
} = {}) => {
	const semaphore = new Semaphore(maxConcurrency, maxWaiting);
	const isAllowed = accessCheck(accessKeySha256);

	const convert = async (req: http.IncomingMessage, res: http.ServerResponse) => {
		// Wait for a slot before reading the body, so memory stays bounded.
		const slot = semaphore.tryAcquire();
		if (!slot) {
			throw new ConversionError('busy');
		}
		await slot;
		let dir: string | undefined;
		try {
			const { request, uploads } = await parseRequest(req);
			const uploadNames = new Set(uploads.map((upload) => upload.name));
			if (!namedFiles(request).every((name) => uploadNames.has(name))) {
				throw new ConversionError('bad_request');
			}
			dir = await fs.mkdtemp(path.join(workRoot, 'job-'));
			const jobDir = dir;
			await Promise.all(
				uploads.map(({ name, data }) =>
					fs.writeFile(path.join(jobDir, name), Readable.fromWeb(data.stream() as any)),
				),
			);
			const { result, files } = await runOperation(request, jobDir);
			await sendResult(res, result, files);
		} finally {
			if (dir) {
				await fs.rm(dir, { recursive: true, force: true });
			}
			semaphore.release();
		}
	};

	const server = http.createServer(async (req, res) => {
		const { pathname } = new URL(req.url ?? '/', 'http://converter');
		try {
			if (req.method === 'GET' && pathname === '/health') {
				sendJson(res, 200, { status: 'ok', ...semaphore.stats });
				return;
			}
			if (req.method === 'POST' && pathname === '/convert') {
				if (!isAllowed(req)) {
					sendJson(res, 401, { error: 'unavailable' });
					req.resume();
					return;
				}
				await convert(req, res);
				return;
			}
			sendJson(res, 404, { error: 'bad_request' });
		} catch (err) {
			const code = err instanceof ConversionError ? err.code : 'conversion_failed';
			if (!(err instanceof ConversionError)) {
				console.error('[converter] unexpected error:', (err as Error)?.name);
			}
			if (!res.headersSent) {
				sendJson(res, statusFor[code], { error: code });
			} else {
				res.destroy();
			}
		}
	});
	server.requestTimeout = 5 * 60 * 1000;
	server.headersTimeout = 30 * 1000;
	return server;
};
