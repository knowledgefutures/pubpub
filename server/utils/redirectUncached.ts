import type { Response } from 'express';

/** Redirects without letting the CDN keep the answer. */
export const redirectUncached = (res: Response, url: string) => {
	res.setHeader('Cache-Control', 'private, no-store');
	return res.redirect(url);
};
