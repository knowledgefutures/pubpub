import { ConversionError } from 'converter/protocol';
import fs from 'fs';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';

import { isWrongFileType, uploadPublicAsset } from 'server/utils/publicAssets';
import { assetsClient } from 'server/utils/s3';
import { isProd } from 'utils/environment';
import { generateHash } from 'utils/hashes';
import { sleep } from 'utils/promises';

import { extensionFor } from './util';

export const getUrlForAssetKey = (assetKey: string) => `https://assets.pubpub.org/${assetKey}`;

export const generateAssetKeyForFile = (filePath: string) => {
	const fileExtension = extensionFor(filePath);
	const folderName = isProd() ? generateHash(8) : '_testing';
	const randomness = Math.floor(Math.random() * 8);
	const now = new Date().getTime();
	return `${folderName}/${randomness}${now}.${fileExtension}`;
};

const blockForAssetFile = async (assetKey: string) => {
	for (let i = 0; i < 5; i++) {
		// biome-ignore lint/performance/noAwaitInLoops: waits for the upload to land
		if (await assetsClient.checkIfFileExists(assetKey)) {
			return;
		}
		await sleep(1000);
	}
	throw new Error('Source file not found');
};

/** Bytes an import may still download. */
export type ByteBudget = { remaining: number };

const spending = (budget?: ByteBudget) =>
	new Transform({
		transform(chunk: Buffer, _, callback) {
			if (budget) {
				budget.remaining -= chunk.length;
				if (budget.remaining < 0) {
					callback(new ConversionError('too_large'));
					return;
				}
			}
			callback(null, chunk);
		},
	});

export const downloadFileFromAssetStore = async (
	assetKey: string,
	filePath: string,
	budget?: ByteBudget,
) => {
	await blockForAssetFile(assetKey);
	const fileStream = await assetsClient.downloadFile(assetKey);
	await pipeline(fileStream, spending(budget), fs.createWriteStream(filePath));
	return filePath;
};

/** Uploads a file and returns its key, or null when its bytes don't match the key's extension. */
export const uploadFileToAssetStore = async (filePath: string, givenAssetKey?: string) => {
	const assetKey = givenAssetKey || generateAssetKeyForFile(filePath);
	try {
		await uploadPublicAsset(assetKey, filePath);
	} catch (error) {
		if (isWrongFileType(error)) {
			return null;
		}
		throw error;
	}
	return assetKey;
};
