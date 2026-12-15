import type { Readable } from 'stream';

import { randomBytes } from 'crypto';

import { exportsClient, getPrivateExportsClient } from 'server/utils/s3';
import { expect } from 'utils/assert';

export const EXPORT_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export const exportDownloadPath = (workerTaskId: string) => `/api/exports/${workerTaskId}/download`;

/** Key for a new account or community export, without its `.zip`. */
export const newExportKey = (kind: 'account' | 'community', ownerId: string) =>
	getPrivateExportsClient()
		? `${kind}/${randomBytes(32).toString('hex')}`
		: `exports/${kind}/${ownerId}/${Date.now()}`;

/** Uploads an export zip; `link` goes in the task output, `emailLink` in the email. */
export const storeExport = async ({
	key,
	body,
	workerTaskId,
	origin,
}: {
	key: string;
	body: Readable;
	workerTaskId?: string;
	origin: string;
}) => {
	const s3Key = `${key}.zip`;
	const privateClient = getPrivateExportsClient();
	if (privateClient) {
		const path = exportDownloadPath(expect(workerTaskId));
		await privateClient.uploadFileSplit(s3Key, body, { queueSize: 10 });
		return { link: path, emailLink: `${origin}${path}` };
	}
	await exportsClient.uploadFileSplit(s3Key, body, { queueSize: 10 });
	const url = await exportsClient.getPresignedUrl(s3Key);
	return { link: url, emailLink: url };
};
