import { ConversionError } from 'converter/protocol';
import { promises as fs, ReadStream } from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';

import { uploadPublicAsset } from '../publicAssets';

const uploadFile = vi.hoisted(() => vi.fn(async (key: string) => ({ url: `https://x/${key}` })));

vi.mock('server/utils/s3', () => ({ assetsClient: { uploadFile } }));

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

describe('uploadPublicAsset', () => {
	it('streams a matching file with its sniffed type', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'public-assets-'));
		const file = path.join(dir, 'image.png');
		await fs.writeFile(file, png);
		await expect(uploadPublicAsset('c1/a.png', file)).resolves.toEqual({
			url: 'https://x/c1/a.png',
		});
		expect(uploadFile).toHaveBeenCalledWith('c1/a.png', expect.any(ReadStream), {
			contentType: 'image/png',
			contentDisposition: undefined,
		});
		await fs.rm(dir, { recursive: true });
	});

	it('sends types that are not inline-safe as attachments', async () => {
		const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
		await uploadPublicAsset('c1/a.svg', svg);
		expect(uploadFile).toHaveBeenLastCalledWith('c1/a.svg', svg, {
			contentType: 'image/svg+xml',
			contentDisposition: 'attachment',
		});
		const html = Buffer.from('<!DOCTYPE html><html></html>');
		await uploadPublicAsset('c1/p2/exports/a.html', html);
		expect(uploadFile).toHaveBeenLastCalledWith('c1/p2/exports/a.html', html, {
			contentType: 'text/html; charset=utf-8',
			contentDisposition: 'attachment',
		});
	});

	it.each([
		['c1/a.png', Buffer.from('<html><script></script></html>')],
		['c1/a.pdf', Buffer.from('<svg></svg>')],
		['c1/a', png],
		['c1/a.exe', png],
	])('refuses %s when the bytes do not match', async (key, bytes) => {
		const upload = uploadPublicAsset(key, bytes);
		await expect(upload).rejects.toBeInstanceOf(ConversionError);
		await expect(upload).rejects.toMatchObject({ code: 'wrong_file_type' });
		expect(uploadFile).not.toHaveBeenCalled();
	});
});
