import type { Request, Response } from 'express';

import { expireSharedCookie } from 'server/utils/sharedCookies';

import { getPPLic } from './getHashedUserId';

const CACHE_COOKIE = 'pp-lic';
const SIGNED_OUT = 'pp-lo';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const getCacheCookieValue = (user: { id: string } | null) => (user ? getPPLic(user) : SIGNED_OUT);

/** Tells the CDN who is signed in on this host, or that nobody is. */
export const setCacheCookie = (req: Request, res: Response, user: { id: string } | null) => {
	expireSharedCookie(req, res, CACHE_COOKIE);
	res.cookie(CACHE_COOKIE, getCacheCookieValue(user), user ? { maxAge: MAX_AGE_MS } : {});
};

/** Leaves the browser like one that never signed in. */
export const clearCacheCookie = (req: Request, res: Response) => {
	expireSharedCookie(req, res, CACHE_COOKIE);
	res.clearCookie(CACHE_COOKIE);
};

/** A browser can send several: one for this host, and one from when all hosts shared it. */
const getSentCacheCookies = (req: Request) =>
	(req.headers.cookie ?? '')
		.split(';')
		.map((cookie) => cookie.trim())
		.filter((cookie) => cookie.startsWith(`${CACHE_COOKIE}=`))
		.map((cookie) => cookie.slice(CACHE_COOKIE.length + 1));

export const hasOutdatedCacheCookie = (req: Request, user: { id: string } | null) => {
	const sent = getSentCacheCookies(req);
	if (!sent.length) {
		return !!user;
	}
	return sent.length > 1 || sent[0] !== getCacheCookieValue(user);
};
