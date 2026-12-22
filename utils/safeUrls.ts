const linkProtocols = ['http:', 'https:', 'mailto:', 'tel:', 'ftp:'];
// Tweets and gists are stored as data: URLs
const embedProtocols = ['http:', 'https:', 'data:'];

const keepProtocols = (url: unknown, protocols: string[]): string | undefined => {
	if (typeof url !== 'string') {
		return undefined;
	}
	try {
		return protocols.includes(new URL(url, 'https://www.pubpub.org').protocol)
			? url
			: undefined;
	} catch {
		return undefined;
	}
};

/** Returns the URL if it's relative or uses a protocol we link to, otherwise undefined. */
export const safeHref = (url: unknown) => keepProtocols(url, linkProtocols);

/** Returns the URL if it can be the `src` of an iframe, otherwise undefined. */
export const safeEmbedUrl = (url: unknown) => keepProtocols(url, embedProtocols);

/** Returns the path if it leads to a page on the current site, otherwise undefined. */
export const safeSitePath = (path: unknown) =>
	typeof path === 'string' && /^\/(?![\s/\\])/.test(path) ? path : undefined;
