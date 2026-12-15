export type SniffedType =
	| 'png'
	| 'jpeg'
	| 'gif'
	| 'webp'
	| 'svg'
	| 'bmp'
	| 'tiff'
	| 'pdf'
	| 'zip'
	| 'text'
	| 'unknown';

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
	bytes.length >= offset + signature.length &&
	signature.every((byte, index) => bytes[offset + index] === byte);

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

const isText = (bytes: Uint8Array) => {
	const sample = bytes.subarray(0, 8192);
	if (sample.includes(0)) {
		return false;
	}
	try {
		new TextDecoder('utf-8', { fatal: true }).decode(sample.subarray(0, sample.length - 4));
		return true;
	} catch {
		return false;
	}
};

// An SVG with no DOCTYPE or entity declarations, so nothing is pulled in when it's parsed.
const isPlainSvg = (bytes: Uint8Array) => {
	const head = new TextDecoder().decode(bytes.subarray(0, 4096)).toLowerCase();
	return /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/.test(head);
};

/** What a file is, from its first bytes. */
export const sniffFileType = (bytes: Uint8Array): SniffedType => {
	if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
	if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
	if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'gif';
	if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'webp';
	if (startsWith(bytes, ascii('BM'))) return 'bmp';
	if (
		startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) ||
		startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a])
	) {
		return 'tiff';
	}
	if (startsWith(bytes, ascii('%PDF-'))) return 'pdf';
	if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return 'zip';
	if (isText(bytes)) return isPlainSvg(bytes) ? 'svg' : 'text';
	return 'unknown';
};

const typesForExtension: Record<string, SniffedType[]> = {
	png: ['png'],
	jpg: ['jpeg'],
	jpeg: ['jpeg'],
	gif: ['gif'],
	webp: ['webp'],
	svg: ['svg'],
	bmp: ['bmp'],
	tif: ['tiff'],
	tiff: ['tiff'],
	pdf: ['pdf'],
	docx: ['zip'],
	epub: ['zip'],
	odt: ['zip'],
	zip: ['zip'],
	md: ['text'],
	txt: ['text'],
	tex: ['text'],
	xml: ['text'],
	html: ['text'],
	json: ['text'],
};

/** Whether a file's bytes match what its extension says it is. */
export const matchesExtension = (bytes: Uint8Array, extension: string) => {
	const allowed = typesForExtension[extension.toLowerCase().replace(/^\./, '')];
	return !!allowed && allowed.includes(sniffFileType(bytes));
};

export const imageMimeTypes: Partial<Record<SniffedType, string>> = {
	png: 'image/png',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	svg: 'image/svg+xml',
};
