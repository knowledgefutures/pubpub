import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { uploadAndConvertImages } from 'utils/import/uploadAndConvertImages';

import { uploadFileToAssetStore } from '../assetStore';
import { downloadAndConvertFiles } from '../download';
import { uploadExtractedMedia } from '../extractedMedia';
import { createTransformResources } from '../resources';

const s3 = vi.hoisted(() => ({
	uploadFile: vi.fn(async () => ({ url: '' })),
	checkIfFileExists: vi.fn(async () => true),
	downloadFile: vi.fn(),
}));
const converted = vi.hoisted(() => ({ path: '' }));

vi.mock('server/utils/s3', () => ({ assetsClient: s3 }));
vi.mock('../images', () => ({
	convertFileTypeIfNecessary: async (filePath: string) =>
		filePath.endsWith('.pdf') ? converted.path : filePath,
}));

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const html = Buffer.from('<html><script></script></html>');

let dir: string;

const write = async (name: string, bytes: Buffer) => {
	const filePath = path.join(dir, name);
	await fs.mkdir(path.dirname(filePath), { recursive: true });
	await fs.writeFile(filePath, bytes);
	return filePath;
};

const uploadedKeys = () => s3.uploadFile.mock.calls.map((call: unknown[]) => call[0]);

beforeEach(async () => {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), 'import-uploads-'));
});

afterEach(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

describe('import uploads', () => {
	it('return no key for a file whose bytes do not match', async () => {
		expect(await uploadFileToAssetStore(await write('fake.png', html))).toBeNull();
		expect(await uploadFileToAssetStore(await write('real.png', png))).toMatch(/\.png$/);
		expect(uploadedKeys()).toHaveLength(1);
	});

	it('skip extracted media that do not match', async () => {
		const media = await uploadExtractedMedia([
			{ name: '_extracted/0.png', path: await write('0.png', png) },
			{ name: '_extracted/1.png', path: await write('1.png', html) },
		]);
		expect(media.map((m) => m.clientPath)).toEqual(['_extracted/0.png']);
		expect(uploadedKeys()).toEqual([media[0].assetKey]);
	});

	it('warn about pending images that do not match', async () => {
		const resources = createTransformResources({
			sourceFiles: [
				{ clientPath: 'good.png', tmpPath: await write('good.png', png) },
				{ clientPath: 'bad.png', tmpPath: await write('bad.png', html) },
			],
			document: { clientPath: 'doc.md' },
			bibliographyItems: {},
			fragments: {} as any,
		});
		resources.image('good.png');
		resources.image('bad.png');
		await resources.uploadPendingResources();
		expect(resources.getWarnings()).toEqual([
			{ type: 'missingImage', unableToUpload: true, path: 'bad.png' },
		]);
		expect(uploadedKeys()).toHaveLength(1);
	});

	it('skip converted downloads that do not match', async () => {
		converted.path = await write('converted.png', html);
		s3.downloadFile.mockImplementation(async () => Readable.from([Buffer.from('%PDF-1.7')]));
		const files = await downloadAndConvertFiles(
			[
				{ id: 1, assetKey: 'k/doc.md', clientPath: 'doc.md', state: 'complete' },
				{ id: 2, assetKey: 'k/fig.pdf', clientPath: 'fig.pdf', state: 'complete' },
			] as any,
			dir,
		);
		expect(files.map((f) => f.clientPath)).toEqual(['doc.md']);
		expect(s3.uploadFile).not.toHaveBeenCalled();
	});

	it('skip uploaded images that do not match', async () => {
		await write('good.png', png);
		await write('bad.png', html);
		await write('doc.md', Buffer.from('# Hi'));
		const files = await uploadAndConvertImages(
			[
				{ clientPath: 'good.png' },
				{ clientPath: 'bad.png' },
				{ clientPath: 'doc.md' },
			] as any,
			dir,
		);
		expect(files.map((f) => [f.clientPath, 'assetKey' in f])).toEqual([
			['good.png', true],
			['doc.md', false],
		]);
		expect(uploadedKeys()).toHaveLength(1);
	});
});
