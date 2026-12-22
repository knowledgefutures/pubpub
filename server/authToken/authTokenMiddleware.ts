import type { RequestHandler } from 'express';

import passport from 'passport';

import { runWithRequestLimits } from 'server/requestLimits';
import { ForbiddenError } from 'server/utils/errors';

const isAccountPath = (path: string) => /^\/api\/account(\/|$)/i.test(path);

export const authTokenMiddleware: RequestHandler = async (req, res, next) => {
	/** You are only allowed to access API routes with token */
	if (!req.path.includes('/api')) {
		return next();
	}

	/** Do not try to authenticate by token if user is already authenticated */
	if (req.user != null) {
		return next();
	}

	try {
		const authenticate = new Promise((resolve, reject) => {
			passport.authenticate('bearer', (authErr: Error, user: any) => {
				if (authErr) {
					return reject(authErr);
				}
				return resolve(user);
			})(req, res);
		});

		const user = (await authenticate) as typeof req.user;
		req.user = user;
		if (user) {
			res.setHeader('Cache-Control', 'private, no-store');
		}

		if (user && req.authTokenCommunityId) {
			if (isAccountPath(req.path)) {
				throw new ForbiddenError(new Error('Account routes cannot be used with a token'));
			}
			const token = { userId: user.id, communityId: req.authTokenCommunityId };
			return runWithRequestLimits({ token }, next);
		}

		return next();
	} catch (err) {
		return next(err);
	}
};
