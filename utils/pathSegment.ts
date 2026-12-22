/** Encodes a value as exactly one segment of a URL path. */
export const pathSegment = (value: string) => {
	if (value === '' || value === '.' || value === '..') {
		throw new Error(`Not a path segment: "${value}"`);
	}
	return encodeURIComponent(value);
};
