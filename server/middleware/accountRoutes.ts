import type { RequestHandler } from 'express';

import { Router } from 'express';

import { APP_URL } from 'server/kf/oidc.server';
import { isAppHost } from 'server/kf/sessionTransfer';
import { isCommunitySessionBy } from 'server/requestLimits';
import { redirectUncached } from 'server/utils/redirectUncached';

const accountPages = [
	'/community/create',
	'/org/*',
	'/orgs/docs',
	'/orgs/pricing',
	'/auth/zotero',
	'/auth/zotero/redirect',
];

const accountApis = [
	'/api/account',
	'/api/account/*',
	'/api/communityTemplates',
	'/api/communityTemplates/*',
	'/api/orgs',
	'/api/orgs/*',
];

const redirectToAppHost: RequestHandler = (req, res, next) =>
	isAppHost(req) ? next() : redirectUncached(res, `${APP_URL}${req.originalUrl}`);

/** Compares the decoded param, as the pages do. */
const redirectToAppHostIf =
	(param: string, value: string): RequestHandler =>
	(req, res, next) =>
		req.params[param].toLowerCase() === value ? redirectToAppHost(req, res, next) : next();

const refuseCommunitySession: RequestHandler = (req, res, next) => {
	if (!isCommunitySessionBy(req.user?.id)) {
		return next();
	}
	const { host } = new URL(APP_URL);
	return res
		.status(403)
		.json({ error: 'wrongHost', message: `This is only possible on ${host}.` });
};

/** A community's own pages ask for consent, and nothing else about the account. */
const refuseCommunitySessionExceptConsent: RequestHandler = (req, res, next) => {
	const { userId: _, gdprConsent: __, ...otherValues } = req.body ?? {};
	return Object.keys(otherValues).length ? refuseCommunitySession(req, res, next) : next();
};

/** Things about a person's account, as opposed to one community, happen on the app's own host. */
export const accountRoutes = Router();

accountRoutes.get(accountPages, redirectToAppHost);
accountRoutes.get('/legal/:tab', redirectToAppHostIf('tab', 'settings'));
accountRoutes.get('/user/:slug/:mode', redirectToAppHostIf('mode', 'edit'));
accountRoutes.all(accountApis, refuseCommunitySession);
accountRoutes.all(['/api/authTokens', '/api/authTokens/:id'], refuseCommunitySession);
accountRoutes.post(['/api/communities', '/api/password-reset'], refuseCommunitySession);
accountRoutes.put(
	['/api/users/fromForm', '/api/userNotificationPreferences'],
	refuseCommunitySession,
);
accountRoutes.put('/api/users', refuseCommunitySessionExceptConsent);
accountRoutes.delete('/api/integrationDataOAuth1', refuseCommunitySession);
