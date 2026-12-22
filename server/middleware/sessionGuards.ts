import type { Request, RequestHandler } from 'express';

import { isAppHost } from 'server/kf/sessionTransfer';
import { runWithRequestLimits } from 'server/requestLimits';
import { getPublicHost, getSessionHost } from 'server/utils/publicHost';
import { expireSharedCookie } from 'server/utils/sharedCookies';
import { findCommunityByHostname } from 'utils/ensureUserIsCommunityAdmin';

const isSecure = process.env.NODE_ENV === 'production';

/** Browsers keep a cookie with the `__Host-` prefix to the host that set it. */
export const SESSION_COOKIE = isSecure ? '__Host-pubpub' : 'pubpub-session';

const OLD_SESSION_COOKIE = 'connect.sid';

/** Removes the session cookie that all of the platform's hosts used to share. */
export const expireOldSessionCookie = (): RequestHandler => (req, res, next) => {
	if (OLD_SESSION_COOKIE in req.cookies) {
		res.clearCookie(OLD_SESSION_COOKIE, { path: '/' });
		expireSharedCookie(req, res, OLD_SESSION_COOKIE);
	}
	next();
};

/** Gives req.logIn a new session id, unless the session already belongs to that user. */
export const newSessionOnLogin = (): RequestHandler => {
	return (req, _res, next) => {
		const logIn = req.logIn as (user: any, options: any, done: any) => void;
		const logInWithNewSession = (user: any, options: any, done?: (err?: any) => void) => {
			const callback = typeof options === 'function' ? options : done;
			const logInOptions = typeof options === 'function' ? {} : options;
			const isSameUser = req.session.passport?.user && req.user?.id === user.id;
			if (isSameUser) {
				return logIn.call(req, user, logInOptions, callback);
			}
			req.session.regenerate((err) => {
				if (err) return callback(err);
				req.session.host = getSessionHost(req);
				logIn.call(req, user, logInOptions, callback);
			});
		};
		req.logIn = req.login = logInWithNewSession;
		next();
	};
};

const createCommunityIdGetter = (req: Request) => {
	let communityId: Promise<string | null> | undefined;
	return () => {
		communityId ??= findCommunityByHostname(req.hostname).then((c) => c?.id ?? null);
		return communityId;
	};
};

/** A session counts only on the host it was made on, and off the app's own host for one community. */
export const sessionHostMiddleware = (): RequestHandler => {
	return (req, _res, next) => {
		if (req.user && req.session.host !== getSessionHost(req)) {
			req.user = undefined;
		}
		if (!req.user || isAppHost(req)) {
			return next();
		}
		const communitySession = {
			userId: req.user.id,
			getCommunityId: createCommunityIdGetter(req),
		};
		return runWithRequestLimits({ communitySession }, next);
	};
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const isFromSameHost = (req: Request) => {
	const { origin, 'sec-fetch-site': site } = req.headers;
	if (site === 'same-origin' || site === 'none') return true;
	// Scripts and the SDK send neither header.
	if (!origin) return !site;
	const localhost = String(req.headers.localhost ?? '').split(':')[0];
	try {
		return [getPublicHost(req), localhost].includes(new URL(origin).hostname);
	} catch {
		return false;
	}
};

const LOGIN_PATH = /^\/api\/(login(\/.*)?|users\/?)$/i;
const LOGOUT_PATH = /^\/api\/logout\/?$/i;

/** Changes made with a session cookie, logins, and logouts have to come from a page on the same host. */
export const sameHostGuard = (): RequestHandler => {
	return (req, res, next) => {
		const isChange = !SAFE_METHODS.has(req.method) || LOGOUT_PATH.test(req.path);
		const usesSession = req.user || LOGIN_PATH.test(req.path);
		if (!isChange || !usesSession || isFromSameHost(req)) {
			return next();
		}
		return res.status(403).json({
			error: 'crossOrigin',
			message: 'This request has to come from the same site.',
		});
	};
};
