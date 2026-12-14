// Exports only reference https media.
export const isAllowedExportMediaUrl = (url: unknown) =>
	typeof url === 'string' && /^https:\/\/[^/]/i.test(url);
