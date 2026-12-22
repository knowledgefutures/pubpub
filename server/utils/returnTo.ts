const BASE = 'https://base.invalid';

/** `value` as a path on the current host, or '/' if it is anything else. */
export const safeReturnTo = (value: unknown): string => {
	if (typeof value !== 'string' || !value.startsWith('/')) return '/';
	try {
		const url = new URL(value, BASE);
		const path = `${url.pathname}${url.search}${url.hash}`;
		return url.origin === BASE && !path.startsWith('//') ? path : '/';
	} catch {
		return '/';
	}
};
