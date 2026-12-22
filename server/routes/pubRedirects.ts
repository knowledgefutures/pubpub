import type { DefinitelyHas } from 'types';

import { Router } from 'express';
import queryString, { type ParsedQuery } from 'query-string';

import { Community, Pub, Release } from 'server/models';
import { handleErrors } from 'server/utils/errors';
import { redirectUncached } from 'server/utils/redirectUncached';
import { hostIsValid } from 'server/utils/routes';

export const router = Router();

const getParams = (req) => {
	return {
		slug: req.params.slug.toLowerCase(),
		versionNumber: req.params.versionNumber,
		manageMode: req.params.manageMode,
	};
};

/* Redirect /pub/slug paths on www.pubpub.org */
router.get('/pub/:slug', async (req, res, next) => {
	if (!hostIsValid(req, 'pubpub')) {
		return next();
	}
	try {
		const pubData = (await Pub.findOne({
			/* The replace statement is to capture v3 pub slug conventions */
			where: { slug: req.params.slug.replace(/_/gi, '-').toLowerCase() },
			attributes: ['id'],
			include: [{ model: Community, as: 'community', attributes: ['subdomain', 'domain'] }],
		})) as DefinitelyHas<Pub, 'community'>;
		if (pubData) {
			const newDomain = pubData.community.domain
				? pubData.community.domain
				: `${pubData.community.subdomain}.pubpub.org`;
			return redirectUncached(
				res,
				`https://${newDomain}/pub/${req.params.slug.replace(/_/gi, '-')}`,
			);
		}
		return next();
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

/* Redirect /pub/slug paths on communities to appropriate release or draft */
router.get('/pub/:slug', async (req, res, next) => {
	if (!hostIsValid(req, 'community')) {
		return next();
	}
	try {
		const { slug } = getParams(req);
		const prefix = `/pub/${slug}`;
		const pubData = await Pub.findOne({
			where: { slug },
			attributes: ['id'],
			include: [{ model: Release, as: 'releases' }],
		});
		if (!pubData) {
			throw new Error('Pub Not Found');
		}

		const baseUrl =
			pubData.releases && pubData.releases.length
				? `${prefix}/release/${pubData.releases.length}`
				: `${prefix}/draft`;

		const redirectUrl = queryString.stringifyUrl({
			url: baseUrl,
			query: req.query as ParsedQuery,
		});
		return res.redirect(redirectUrl);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});

/* Redirect legacy /pub/slug/branch routes */
router.get(
	['/pub/:slug/branch/:branchShortId', '/pub/:slug/branch/:branchShortId/:versionNumber'],
	async (req, res, next) => {
		if (!hostIsValid(req, 'community')) {
			return next();
		}
		try {
			const { slug, versionNumber } = getParams(req);
			const prefix = `/pub/${slug}`;
			const pubData = await Pub.findOne({
				where: { slug },
				attributes: ['id', 'slug', 'viewHash', 'editHash'],
			});

			if (!pubData) {
				throw new Error('Pub Not Found');
			}

			const baseUrl = versionNumber
				? `${prefix}/release/${parseInt(versionNumber, 10)}`
				: prefix;

			const redirectUrl = queryString.stringifyUrl({
				url: baseUrl,
				query: req.query as ParsedQuery,
			});
			return res.redirect(redirectUrl);
		} catch (err) {
			return handleErrors(req, res, next)(err);
		}
	},
);

/* Redirect /pub/slug/manage  */
router.get(['/pub/:slug/manage/', '/pub/:slug/manage/:manageMode'], async (req, res, next) => {
	if (!hostIsValid(req, 'community')) {
		return next();
	}
	try {
		const { slug, manageMode } = getParams(req);
		const modeString = manageMode ? `/${manageMode}` : '';
		return res.redirect(`/dash/pub/${slug}/settings${modeString}`);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});
