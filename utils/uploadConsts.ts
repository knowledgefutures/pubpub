/** Maximum file size (in bytes) allowed for user-initiated uploads. */
export const MAX_UPLOAD_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB

const inlineContentTypes = new Set([
	'image/apng',
	'image/avif',
	'image/bmp',
	'image/gif',
	'image/jpeg',
	'image/jpg',
	'image/png',
	'image/tiff',
	'image/webp',
	'video/mp4',
	'video/mpeg',
	'video/ogg',
	'video/quicktime',
	'video/webm',
	'video/x-m4v',
	'audio/aac',
	'audio/flac',
	'audio/mp4',
	'audio/mpeg',
	'audio/ogg',
	'audio/wav',
	'audio/wave',
	'audio/webm',
	'audio/x-flac',
	'audio/x-m4a',
	'audio/x-wav',
	'application/pdf',
]);

/** Types a browser may open in place; everything else must be served as a download. */
export const canServeInline = (contentType: string) =>
	inlineContentTypes.has(contentType.trim().toLowerCase());
