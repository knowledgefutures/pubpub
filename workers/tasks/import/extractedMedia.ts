import { uploadFileToAssetStore } from './assetStore';
import { convertFileTypeIfNecessary } from './images';

/** Uploads media the converter pulled out of a document; `name` is how the document refers to it. */
export const uploadExtractedMedia = async (media: { name: string; path: string }[]) => {
	if (media.length) {
		console.log('Uploading extracted media...');
	}
	const uploaded = await Promise.all(
		media.map(async ({ name, path }) => {
			const filePath = await convertFileTypeIfNecessary(path);
			const assetKey = await uploadFileToAssetStore(filePath);
			return assetKey ? { assetKey, clientPath: name } : null;
		}),
	);
	return uploaded.filter((file) => file !== null);
};
