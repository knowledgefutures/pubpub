import { uploadPublicAsset } from 'server/utils/publicAssets';
import { generateExportKey } from 'utils/export/keys';

const PUBSTASH_URL = 'http://pubstash:8080';

/** Prints the HTML to a PDF in pubstash, uploads it, and returns its URL. */
export const exportWithPaged = async (
	html: string,
	opts: { communityId: string; pubId: string },
) => {
	const accessKey = process.env.ACCESS_KEY;
	const response = await fetch(`${PUBSTASH_URL}/convert?format=pdf`, {
		method: 'POST',
		body: html,
		headers: {
			'Content-Type': 'text/plain',
			...(accessKey && { Authorization: accessKey }),
		},
	});

	if (!response.ok) {
		throw new Error(`PDF export failed: ${await response.text()}`);
	}

	const pdf = Buffer.from(await response.arrayBuffer());
	const key = generateExportKey(opts.communityId, opts.pubId, 'pdf');
	const { url } = await uploadPublicAsset(key, pdf);
	return url;
};
