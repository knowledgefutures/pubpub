import { Router } from 'express';
import { pipeline, Readable } from 'stream';
import { promisify } from 'util';

import { createPubExportsForLatestRelease } from 'server/export/queries';
import { defer } from 'server/utils/deferred';
import { ForbiddenError, handleErrors, NotFoundError } from 'server/utils/errors';
import { getInitialData } from 'server/utils/initData';
import { getPubForRequest } from 'server/utils/queryHelpers';
import { hostIsValid } from 'server/utils/routes';
import { wrap } from 'server/wrap';
import { getBestDownloadUrl } from 'utils/pub/downloads';

export const router = Router();

const parseUrl = (url: string) => {
	try {
		return new URL(url);
	} catch {
		return null;
	}
};

// Only files on our own asset host are served from this origin; anything else is a redirect.
export const isProxiableDownloadUrl = (url: string) => {
	const parsed = parseUrl(url);
	return (
		!!parsed &&
		parsed.protocol === 'https:' &&
		parsed.hostname === 'assets.pubpub.org' &&
		parsed.port === '' &&
		parsed.username === '' &&
		parsed.password === ''
	);
};

const isRedirectableDownloadUrl = (url: string) => {
	const parsed = parseUrl(url);
	return !!parsed && (parsed.protocol === 'https:' || parsed.protocol === 'http:');
};

router.get(
	['/pub/:pubSlug/download', '/pub/:pubSlug/download/:format'],
	wrap(async (req, res, next) => {
		if (!hostIsValid(req, 'community')) {
			return next();
		}
		try {
			const initialData = await getInitialData(req);
			const { pubSlug, format = null } = req.params;

			const pubData = await getPubForRequest({ slug: pubSlug, initialData });
			const bestPubDownloadUrl = getBestDownloadUrl(pubData, format);

			if (!pubData || pubData.releases.length === 0) {
				throw new ForbiddenError();
			}

			if (bestPubDownloadUrl && isProxiableDownloadUrl(bestPubDownloadUrl)) {
				const downloadResponse = await fetch(bestPubDownloadUrl, { redirect: 'manual' });
				if (downloadResponse.ok && downloadResponse.body) {
					res.attachment(bestPubDownloadUrl);
					return promisify(pipeline)(Readable.fromWeb(downloadResponse.body as any), res);
				}
			} else if (bestPubDownloadUrl && isRedirectableDownloadUrl(bestPubDownloadUrl)) {
				return res.redirect(bestPubDownloadUrl);
			}

			// If there's no download URL then we'll want to regenerate the Pub's exports to produce
			// an auto-generated PDF. We generally shouldn't get into this state, since those are
			// generated when a Pub is released -- and this route only works for released Pubs.
			defer(async () => {
				await createPubExportsForLatestRelease(pubData.id);
			});

			throw new NotFoundError();
		} catch (err) {
			return handleErrors(req, res, next)(err);
		}
	}),
);
