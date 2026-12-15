import { limits } from 'converter/protocol';
import { promises as fs } from 'fs';
import path from 'path';

import { fetchPublicFile } from 'server/utils/publicFetch';
import { type SniffedType, sniffFileType } from 'utils/fileSignatures';

const extensions: Partial<Record<SniffedType, string>> = {
	png: 'png',
	jpeg: 'jpg',
	gif: 'gif',
	webp: 'webp',
	svg: 'svg',
};

type PandocJsonImage = { t: 'Image'; c: [unknown, unknown[], [string, string]] };

const isImage = (node: any): node is PandocJsonImage =>
	node?.t === 'Image' &&
	Array.isArray(node.c) &&
	Array.isArray(node.c[2]) &&
	typeof node.c[2][0] === 'string';

/** Replaces each Image in emitted pandoc JSON with whatever `replace` returns. */
const mapImages = (node: unknown, replace: (image: PandocJsonImage) => unknown): unknown => {
	if (Array.isArray(node)) {
		return node.map((child) => mapImages(child, replace));
	}
	if (isImage(node)) {
		return replace(node);
	}
	if (node && typeof node === 'object') {
		return Object.fromEntries(
			Object.entries(node).map(([key, value]) => [key, mapImages(value, replace)]),
		);
	}
	return node;
};

const runEach = async <T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>) => {
	const queue = [...items];
	await Promise.all(
		Array.from({ length: concurrency }, async () => {
			for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
				// biome-ignore lint/performance/noAwaitInLoops: each worker takes the next item
				await fn(item);
			}
		}),
	);
};

export type ExportMediaOptions = {
	maxFiles?: number;
	maxBytes?: number;
	maxFileBytes?: number;
	timeoutMs?: number;
	fetchFile?: typeof fetchPublicFile;
};

/**
 * Downloads a document's https images into `dir` for the converter, which has no network.
 * Images that can't be fetched become their alt text.
 */
export const fetchExportMedia = async <Doc extends object>(
	doc: Doc,
	dir: string,
	{
		maxFiles = limits.exportMedia,
		maxBytes = limits.exportMediaBytes,
		maxFileBytes = 25 * 1024 * 1024,
		timeoutMs = 30 * 1000,
		fetchFile = fetchPublicFile,
	}: ExportMediaOptions = {},
) => {
	const urls = new Set<string>();
	mapImages(doc, (image) => {
		urls.add(image.c[2][0]);
		return image;
	});
	const fetched = new Map<string, { name: string; path: string }>();
	let totalBytes = 0;
	let index = 0;
	await runEach([...urls].slice(0, maxFiles), 4, async (url) => {
		try {
			const bytes = await fetchFile(url, { maxBytes: maxFileBytes, timeoutMs });
			const extension = extensions[sniffFileType(bytes)];
			if (!extension || totalBytes + bytes.length > maxBytes) {
				return;
			}
			totalBytes += bytes.length;
			const name = `m${index++}.${extension}`;
			const filePath = path.join(dir, name);
			await fs.writeFile(filePath, bytes);
			fetched.set(url, { name, path: filePath });
		} catch (err) {
			console.warn('[export] image not fetched:', (err as Error)?.message);
		}
	});
	const document = mapImages(doc, (image) => {
		const file = fetched.get(image.c[2][0]);
		if (file) {
			return { ...image, c: [image.c[0], image.c[1], [file.name, image.c[2][1]]] };
		}
		return { t: 'Span', c: [['', [], []], image.c[1]] };
	}) as Doc;
	return { document, media: [...fetched.values()] };
};
