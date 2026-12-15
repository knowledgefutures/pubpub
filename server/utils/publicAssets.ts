import { ConversionError } from 'converter/protocol';
import fs from 'fs';
import path from 'path';

import { contentTypeFor } from 'utils/fileSignatures';
import { canServeInline } from 'utils/uploadConsts';

import { assetsClient } from './s3';

const headBytes = 8192;

const readHead = async (filePath: string) => {
	const handle = await fs.promises.open(filePath, 'r');
	try {
		const { buffer, bytesRead } = await handle.read(Buffer.alloc(headBytes), 0, headBytes, 0);
		return buffer.subarray(0, bytesRead);
	} finally {
		await handle.close();
	}
};

export const isWrongFileType = (error: unknown) =>
	error instanceof ConversionError && error.code === 'wrong_file_type';

/** Uploads a file (by path) or buffer to the public bucket, if its bytes match the key's extension. */
export const uploadPublicAsset = async (key: string, file: string | Buffer) => {
	const head = typeof file === 'string' ? await readHead(file) : file.subarray(0, headBytes);
	const contentType = contentTypeFor(head, path.extname(key));
	if (!contentType) {
		throw new ConversionError('wrong_file_type');
	}
	const body = typeof file === 'string' ? fs.createReadStream(file) : file;
	return assetsClient.uploadFile(key, body, {
		contentType,
		contentDisposition: canServeInline(contentType) ? undefined : 'attachment',
	});
};
