import { conversionErrorMessage } from 'converter/protocol';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { storedTaskError } from 'workers/taskErrors';

import { uploadDocument } from '../util';

const uploadFile = vi.hoisted(() => vi.fn(async (key: string) => ({ url: `https://x/${key}` })));

vi.mock('server/utils/s3', () => ({ assetsClient: { uploadFile } }));

describe('uploadDocument', () => {
	let dir: string;

	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'export-upload-'));
	});

	afterEach(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	it('uploads an export that matches its format', async () => {
		const file = path.join(dir, 'out.docx');
		await fs.writeFile(file, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]));
		const url = await uploadDocument('c1', 'p2', { path: file }, 'docx');
		expect(url).toMatch(/^https:\/\/x\/cc1\/pp2\/exports\/[0-9a-f]+\.docx$/);
		expect(uploadFile).toHaveBeenCalledWith(expect.any(String), expect.anything(), {
			contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
			contentDisposition: 'attachment',
		});
	});

	it('fails with a fixed code when it does not', async () => {
		const file = path.join(dir, 'out.docx');
		await fs.writeFile(file, '<html><script></script></html>');
		const error = await uploadDocument('c1', 'p2', { path: file }, 'docx').catch((e) => e);
		expect(error.code).toBe('wrong_file_type');
		expect(storedTaskError('export', error)).toBe(conversionErrorMessage('wrong_file_type'));
		expect(uploadFile).not.toHaveBeenCalled();
	});
});
