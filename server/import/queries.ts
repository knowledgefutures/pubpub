import type { ImportBody } from 'utils/api/schemas/import';

import { isOwnUploadKey } from 'server/uploadPolicy/keys';
import { ForbiddenError } from 'server/utils/errors';
import { addWorkerTask } from 'server/utils/workers';

export const assertOwnUploads = (sourceFiles: ImportBody['sourceFiles'], userId: string) => {
	if (!sourceFiles.every(({ assetKey }) => isOwnUploadKey(assetKey, userId))) {
		throw new ForbiddenError(new Error('Import files must be your own uploads'));
	}
};

/** Starts an import of files the user uploaded themselves. */
export const createImport = async (
	{ sourceFiles, importerFlags = {} }: ImportBody,
	userId: string,
) => {
	assertOwnUploads(sourceFiles, userId);
	return addWorkerTask({
		type: 'import',
		input: { sourceFiles, importerFlags },
		userId,
	});
};
