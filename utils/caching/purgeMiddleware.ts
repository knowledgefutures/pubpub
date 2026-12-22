import type { NextFunction, Request, Response } from 'express';

import type { createCachePurgeDebouncer } from './createCachePurgeDebouncer';

import { defer } from 'server/utils/deferred';

import { getPPLic } from './getHashedUserId';
import { shouldntPurge } from './skipPurgeConditions';

const ALLOWED_METHODS = ['POST', 'PUT', 'DELETE', 'PATCH'] as const;
type AllowedMethods = (typeof ALLOWED_METHODS)[number];

/** There are some routes that look like they change data, but they don't. */
const nonPurgeNonGetRoutes = {
	'/api/pubs/many': ['POST'],
	'/api/upload': ['POST'],
	'/api/pubs/text/convert': ['POST'],
	'/api/login': ['POST'],
	'/api/register': ['POST'],
	'/api/signup': ['POST'],
	'/api/subscribe': ['POST'],
	'/api/password-reset': ['POST'],
	'/api/ev': ['POST'],
	'/api/editor/latex-render': ['POST'],
	'/api/editor/citation-format': ['POST'],
	'/api/activityItems': ['POST'],
	/** Exports get purged in the export task */
	'/api/export': ['POST'],
	/**
	 * Community export is a special case, it's not a CRUD operation and it only affects non-cached routes
	 * (community admin dashboard) Also, otherwise exporting would put a lot of stress on the app
	 */
	'/api/communities/export': ['POST'],
	// shouldnt purge the community where we access the superadmin dash
	'/api/spamTags': ['PUT'],
	'/api/spamTags/user': ['DELETE', 'PUT'],
	'/api/spamTags/queryCommunitiesForSpam': ['POST'],
	'/api/spamTags/userRecentDiscussions': ['POST'],
} satisfies {
	[Path in `/api/${string}`]: AllowedMethods[];
};

const nonPurgeMethodsByPath = new Map<string, readonly string[]>(
	Object.entries(nonPurgeNonGetRoutes).map(([path, methods]) => [path.toLowerCase(), methods]),
);

const HOSTNAME = /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/i;

const userPaths = [
	'/api/userNotifications',
	'/api/threads/subscriptions',
	'/api/pubs/subscriptions',
	'/api/userNotificationPreferences',
	'/api/userDismissable',
] as const;

/**
 * These are routes with path parameters that we don't want to purge They aren't easily caught in
 * the map above
 */
const otherNonPurgeRoutes = /\/api\/(pubs|collections)\/[^/]+\/doi\/preview/;

async function getSurrogateTag(req: Request) {
	/** We don't want to purge GET/CORS/HEAD etc requests, that's the whole point! */
	if (!ALLOWED_METHODS.includes(req.method as AllowedMethods)) {
		return null;
	}

	/** Express matches routes in any case, with or without a trailing slash */
	const path = req.path.toLowerCase().replace(/\/$/, '');

	/** Very strong fail safe, but don't purge cache on non-API requests */
	if (!path.startsWith('/api')) {
		return null;
	}

	if (nonPurgeMethodsByPath.get(path)?.includes(req.method)) {
		return null;
	}

	if (otherNonPurgeRoutes.test(path)) {
		return null;
	}

	/**
	 * These routes only affect the user who made the request and should affect the cache across
	 * communities
	 */
	if (userPaths.some((userPath) => userPath.toLowerCase() === path)) {
		return req.user ? getPPLic(req.user) : null;
	}

	/** On Fastly, we set the surrogate tag to the hostname */
	return HOSTNAME.test(req.hostname) ? req.hostname : null;
}

/** Purge domain cache on CRUD operations */
export const purgeMiddleware = (
	schedulePurge: ReturnType<typeof createCachePurgeDebouncer>['schedulePurge'],
) => {
	return async (req: Request, res: Response, next: NextFunction) => {
		if (shouldntPurge()) {
			return next();
		}

		const surrogateTag = await getSurrogateTag(req);

		if (!surrogateTag) {
			return next();
		}

		/** When the request finishes, schedule a purge */
		res.on('finish', () => {
			/** We only now know the status code, so check if the request was actually successful */
			if (res.statusCode >= 400) {
				return;
			}

			defer(async () => {
				/**
				 * This await is here so you can wait on the purge requests using
				 * `finishDeferredTasks` in tests or other short lived processes
				 */
				await schedulePurge(surrogateTag);
			});
		});

		return next();
	};
};
