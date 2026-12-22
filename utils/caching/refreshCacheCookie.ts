import type { RequestHandler } from 'express';

import { clearCacheCookie, hasOutdatedCacheCookie, setCacheCookie } from './cacheCookie';

/** Corrects the cache cookie when it doesn't say who is signed in on this host. */
export const refreshCacheCookie = (): RequestHandler => (req, res, next) => {
	const isTokenRequest = !!req.authTokenCommunityId;
	const user = req.user ?? null;
	if (!isTokenRequest && hasOutdatedCacheCookie(req, user)) {
		// The CDN took this for a request by someone else.
		res.setHeader('Cache-Control', 'private, no-store');
		if (user) {
			setCacheCookie(req, res, user);
		} else {
			clearCacheCookie(req, res);
		}
	}
	next();
};
