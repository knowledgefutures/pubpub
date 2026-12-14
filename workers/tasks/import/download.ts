import type { SourceFile } from 'utils/api/schemas/import';

import { ensureDir } from 'fs-extra';
import path from 'path';
import tmp from 'tmp-promise';

import { downloadFileFromAssetStore, uploadFileToAssetStore } from './assetStore';
import { convertFileTypeIfNecessary } from './images';

tmp.setGracefulCleanup();

export const downloadAndConvertFiles = async (
	sourceFiles: SourceFile[],
	tmpDirectoryPath: string,
) => {
	return Promise.all(
		sourceFiles.map(async (sourceFile) => {
			const { assetKey, clientPath } = sourceFile;
			const tmpPath = path.resolve(tmpDirectoryPath, clientPath);
			if (!tmpPath.startsWith(path.resolve(tmpDirectoryPath) + path.sep)) {
				throw new Error(`Invalid file path: ${clientPath}`);
			}
			await ensureDir(path.dirname(tmpPath));
			await downloadFileFromAssetStore(assetKey, tmpPath);
			const convertedTmpPath = await convertFileTypeIfNecessary(tmpPath);
			if (convertedTmpPath !== tmpPath) {
				const convertedKey = await uploadFileToAssetStore(convertedTmpPath);
				return { ...sourceFile, assetKey: convertedKey, tmpPath: convertedTmpPath };
			}
			return { ...sourceFile, tmpPath };
		}),
	);
};
