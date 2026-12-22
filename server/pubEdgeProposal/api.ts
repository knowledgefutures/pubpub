import { Router } from 'express';

import { ForbiddenError } from 'server/utils/errors';
import { wrap } from 'server/wrap';
import { extractDoiFromUrl, isDoi } from 'utils/crossref/parseDoi';
import { parseUrl } from 'utils/urls';

import {
	createPubEdgeProposalFromArbitraryUrl,
	createPubEdgeProposalFromCrossrefDoi,
	getPubDataFromUrl,
} from './queries';

export const router = Router();

router.get(
	'/api/pubEdgeProposal',
	wrap(async (req, res) => {
		if (!req.user?.id) {
			throw new ForbiddenError();
		}
		const { object } = req.query;
		const url = parseUrl(object);

		let edge = null;

		if (url) {
			const pub = await getPubDataFromUrl(url, req.user.id);

			if (pub) {
				// @ts-expect-error ts-migrate(2322) FIXME: Type '{ targetPub: any; }' is not assignable to ty... Remove this comment to see the full error message
				edge = { targetPub: pub };
			} else {
				const doi = extractDoiFromUrl(url);

				if (doi) {
					// @ts-expect-error ts-migrate(2322) FIXME: Type '{ externalPublication: { avatar: null; contr... Remove this comment to see the full error message
					edge = await createPubEdgeProposalFromCrossrefDoi(doi);
				} else {
					// @ts-expect-error ts-migrate(2322) FIXME: Type '{ externalPublication: any; } | null' is not... Remove this comment to see the full error message
					edge = await createPubEdgeProposalFromArbitraryUrl(url);
				}
			}
		} else if (isDoi(object)) {
			// @ts-expect-error ts-migrate(2322) FIXME: Type '{ externalPublication: { avatar: null; contr... Remove this comment to see the full error message
			edge = await createPubEdgeProposalFromCrossrefDoi(object);
		}

		return res.status(200).json(edge);
	}),
);
