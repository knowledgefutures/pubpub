import { convertImage } from 'converter/client';

import { extensionFor } from './util';

/** PDFs and TIFFs become PNGs browsers can show; other files are left as they are. */
export const convertFileTypeIfNecessary = async (tmpFilePath: string) => {
	const extension = extensionFor(tmpFilePath);
	if (extension === 'pdf') {
		return convertImage(tmpFilePath, 'pdf');
	}
	if (extension === 'tiff' || extension === 'tif') {
		return convertImage(tmpFilePath, 'tiff');
	}
	return tmpFilePath;
};
