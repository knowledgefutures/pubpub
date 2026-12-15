import { PassThrough } from 'stream';
import { vi } from 'vitest';

import { setEnv } from 'server/env';
import { exportsClient, getPrivateExportsClient } from 'server/utils/s3';

import { newExportKey, storeExport } from '../storage';

const bucket = 'pubpub-test-private-exports';
const ownerId = 'f1b2c3d4-0000-4000-8000-000000000000';
const taskId = '0a1b2c3d-0000-4000-8000-000000000000';

afterEach(() => {
	setEnv('PRIVATE_EXPORTS_BUCKET', undefined);
	vi.restoreAllMocks();
});

describe('with PRIVATE_EXPORTS_BUCKET set', () => {
	beforeEach(() => {
		setEnv('PRIVATE_EXPORTS_BUCKET', bucket);
	});

	it('makes random keys that say nothing of the owner or time', () => {
		const keys = [newExportKey('account', ownerId), newExportKey('account', ownerId)];
		for (const key of keys) {
			expect(key).toMatch(/^account\/[0-9a-f]{64}$/);
			expect(key).not.toContain(ownerId);
		}
		expect(keys[0]).not.toEqual(keys[1]);
		expect(newExportKey('community', ownerId)).toMatch(/^community\/[0-9a-f]{64}$/);
	});

	it('uploads to the private bucket and links to the download route', async () => {
		const client = getPrivateExportsClient()!;
		expect(client.bucket).toEqual(bucket);
		const privateUpload = vi.spyOn(client, 'uploadFileSplit').mockResolvedValue();
		const publicUpload = vi.spyOn(exportsClient, 'uploadFileSplit').mockResolvedValue();

		const result = await storeExport({
			key: 'account/abc',
			body: new PassThrough(),
			workerTaskId: taskId,
			origin: 'https://www.pubpub.org',
		});

		expect(privateUpload).toHaveBeenCalledWith('account/abc.zip', expect.anything(), {
			queueSize: 10,
		});
		expect(publicUpload).not.toHaveBeenCalled();
		expect(result).toEqual({
			link: `/api/exports/${taskId}/download`,
			emailLink: `https://www.pubpub.org/api/exports/${taskId}/download`,
		});
	});

	it("presigns on S3's own host", async () => {
		const url = new URL(
			await getPrivateExportsClient()!.getPresignedUrl('account/abc.zip', 900),
		);
		expect(url.hostname.startsWith(`${bucket}.s3.`)).toBe(true);
		expect(url.hostname.endsWith('.amazonaws.com')).toBe(true);
		expect(url.searchParams.get('X-Amz-Expires')).toEqual('900');
	});
});

describe('without PRIVATE_EXPORTS_BUCKET', () => {
	it('keeps the old keys, bucket and presigned links', async () => {
		expect(getPrivateExportsClient()).toBeNull();
		expect(newExportKey('account', ownerId)).toMatch(
			new RegExp(`^exports/account/${ownerId}/\\d+$`),
		);

		const upload = vi.spyOn(exportsClient, 'uploadFileSplit').mockResolvedValue();
		vi.spyOn(exportsClient, 'getPresignedUrl').mockResolvedValue(
			'https://assets.pubpub.org/exports/account/x.zip?sig',
		);

		const result = await storeExport({
			key: 'exports/account/x',
			body: new PassThrough(),
			workerTaskId: taskId,
			origin: 'https://www.pubpub.org',
		});

		expect(upload).toHaveBeenCalledWith('exports/account/x.zip', expect.anything(), {
			queueSize: 10,
		});
		expect(result).toEqual({
			link: 'https://assets.pubpub.org/exports/account/x.zip?sig',
			emailLink: 'https://assets.pubpub.org/exports/account/x.zip?sig',
		});
	});
});
