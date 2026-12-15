import type { SourceFile } from 'utils/api/schemas/import';

import { ensureDir } from 'fs-extra';
import path from 'path';

import { type ByteBudget, downloadFileFromAssetStore, uploadFileToAssetStore } from './assetStore';
import { convertFileTypeIfNecessary } from './images';

/** The most an import downloads, across all of its files. */
export const maxImportBytes = 200 * 1024 * 1024;

export const downloadAndConvertFiles = async (
	sourceFiles: SourceFile[],
	tmpDirectoryPath: string,
) => {
	const budget: ByteBudget = { remaining: maxImportBytes };
	const files = await Promise.all(
		sourceFiles.map(async (sourceFile) => {
			const { assetKey, clientPath } = sourceFile;
			const tmpPath = path.resolve(tmpDirectoryPath, clientPath);
			if (!tmpPath.startsWith(path.resolve(tmpDirectoryPath) + path.sep)) {
				throw new Error('Invalid file path');
			}
			await ensureDir(path.dirname(tmpPath));
			await downloadFileFromAssetStore(assetKey, tmpPath, budget);
			const convertedTmpPath = await convertFileTypeIfNecessary(tmpPath);
			if (convertedTmpPath !== tmpPath) {
				const convertedKey = await uploadFileToAssetStore(convertedTmpPath);
				return convertedKey
					? { ...sourceFile, assetKey: convertedKey, tmpPath: convertedTmpPath }
					: null;
			}
			return { ...sourceFile, tmpPath };
		}),
	);
	return files.filter((file) => file !== null);
};
