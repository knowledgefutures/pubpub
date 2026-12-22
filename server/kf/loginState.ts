/** The sealed OIDC state, tied by a cookie to the browser that starts the login. */

import type { Request, Response } from 'express';

import * as crypto from 'node:crypto';

import { decryptPayload, encryptPayload } from './oidc.server';

const LOGIN_TTL_MS = 30 * 60 * 1000;

const isSecure = process.env.NODE_ENV === 'production';
// The CDN takes any cookie with `pp-lo` in its name for a signed-out visitor.
const LOGIN_COOKIE = isSecure ? '__Host-pubpub-login' : 'pubpub-login';

export type LoginState = {
	/** PKCE code verifier */
	v: string;
	/** Host to return to */
	h?: string;
	/** Path to return to */
	r: string;
	/** Set when this login replaces one that didn't match its browser */
	again?: boolean;
	/** The browser's mark on the host to return to */
	m?: string;
};

type SealedLoginState = LoginState & { b?: string; exp?: number };

const getBrowserId = (req: Request): string | null => {
	const id = req.cookies?.[LOGIN_COOKIE];
	return typeof id === 'string' && /^[\w-]{43}$/.test(id) ? id : null;
};

const setBrowserId = (req: Request, res: Response): string => {
	// Logins started in several tabs share one id.
	const browserId = getBrowserId(req) ?? crypto.randomBytes(32).toString('base64url');
	res.cookie(LOGIN_COOKIE, browserId, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: isSecure,
		maxAge: LOGIN_TTL_MS,
	});
	return browserId;
};

const toMark = (browserId: string) =>
	crypto.createHash('sha256').update(browserId).digest('base64url');

/** Remembers this browser on the current host, and returns a mark to recognize it by. */
export const markBrowser = (req: Request, res: Response): string => toMark(setBrowserId(req, res));

export const isMarkedBrowser = (req: Request, mark: unknown): boolean => {
	const browserId = getBrowserId(req);
	return browserId !== null && toMark(browserId) === mark;
};

export const sealLoginState = (req: Request, res: Response, state: LoginState): string => {
	const payload: SealedLoginState = {
		...state,
		b: setBrowserId(req, res),
		exp: Date.now() + LOGIN_TTL_MS,
	};
	return encryptPayload(payload);
};

/** The state, whether this browser started it recently, and if not, whether to start again. */
export const openLoginState = (
	req: Request,
	sealed: string,
): { state: LoginState; isCurrent: boolean; canRetry: boolean } | null => {
	const payload = decryptPayload<SealedLoginState>(sealed);
	if (!payload?.v) return null;
	const { b, exp, ...state } = payload;
	const isCurrent = !!b && b === getBrowserId(req) && Date.now() <= (exp ?? 0);
	// A state from an earlier version has no `b` or `again`, so there the cookie shows a retry.
	const canRetry = !state.again && (!!b || getBrowserId(req) === null);
	return { state, isCurrent, canRetry };
};
