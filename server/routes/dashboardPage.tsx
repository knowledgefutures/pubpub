import React from 'react';

import { Router } from 'express';

import Html from 'server/Html';
import { ForbiddenError, handleErrors, NotFoundError } from 'server/utils/errors';
import { getInitialData } from 'server/utils/initData';
import { getPage } from 'server/utils/queryHelpers';
import { stripAccessHashes } from 'server/utils/queryHelpers/stripAccessHashes';
import { hostIsValid } from 'server/utils/routes';
import { generateMetaComponents, renderToNodeStream } from 'server/utils/ssr';

export const router = Router();

router.get(['/dash/pages/:subMode'], async (req, res, next) => {
	try {
		if (!hostIsValid(req, 'community')) {
			return next();
		}
		const initialData = await getInitialData(req, { isDashboard: true });

		if (!initialData.scopeData.activePermissions.canView) {
			throw new ForbiddenError();
		}

		const pageSlug = req.params.subMode === 'home' ? '' : req.params.subMode;
		const pageData = await getPage({
			query: { slug: pageSlug },
			initialData,
		});

		if (!initialData.communityData.pages.some((page) => page.id === pageData.id)) {
			throw new NotFoundError();
		}

		// The link is only shown for a private Page, and community managers can make a Page private
		const showsLink =
			initialData.scopeData.activePermissions.canManageCommunity || !pageData.isPublic;

		return renderToNodeStream(
			res,
			<Html
				chunkName="DashboardPage"
				initialData={initialData}
				viewData={{ pageData: showsLink ? pageData : stripAccessHashes(pageData) }}
				headerComponents={generateMetaComponents({
					initialData,
					title: `Pages · ${pageData.title}`,
					unlisted: true,
				})}
			/>,
		);
	} catch (err) {
		return handleErrors(req, res, next)(err);
	}
});
