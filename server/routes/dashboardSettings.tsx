import type { InitialData } from 'types';

import React from 'react';

import { Router } from 'express';

import { getCollectionExports } from 'server/collection/queries';
import { getCommunityExports } from 'server/community/queries';
import { getCommunityDepositTarget } from 'server/depositTarget/queries';
import Html from 'server/Html';
import { FtpTarget } from 'server/models';
import { isUnderlayIntegrationConfigured } from 'server/underlayIntegration/queries';
import { ForbiddenError, handleErrors, NotFoundError } from 'server/utils/errors';
import { getInitialData } from 'server/utils/initData';
import { getPubForRequest } from 'server/utils/queryHelpers';
import { hostIsValid } from 'server/utils/routes';
import { generateMetaComponents, renderToNodeStream } from 'server/utils/ssr';

export const router = Router();

const getSettingsData = async (
	initialData: InitialData,
	pubSlug?: string,
	isAdmin?: boolean,
	collectionSlug?: string,
) => {
	const { activePermissions, elements } = initialData.scopeData;
	const { activeCollection } = elements;
	const [depositTarget, pubData, archives, collectionExports, ftpTargets, underlayConfigured] =
		await Promise.all([
			getCommunityDepositTarget(initialData.communityData.id),
			pubSlug
				? getPubForRequest({
						slug: pubSlug,
						initialData,
						getEdges: 'all',
					})
				: null,
			activePermissions.canAdminCommunity
				? getCommunityExports(initialData.communityData.id)
				: null,
			isAdmin && collectionSlug && activeCollection
				? getCollectionExports(activeCollection.id)
				: null,
			isAdmin && collectionSlug
				? FtpTarget.findAll({
						where: { communityId: initialData.communityData.id },
						attributes: ['id', 'host', 'filePath', 'ftpType', 'name'],
					})
				: null,
			isAdmin ? isUnderlayIntegrationConfigured(initialData.communityData.id) : false,
		]);
	const baseSettingsData = {
		depositTarget,
		archives,
		collectionExports,
		ftpTargets,
		underlayConfigured,
	};
	if (pubSlug) {
		return {
			...baseSettingsData,
			pubData,
		};
	}
	return baseSettingsData;
};

router.get(
	[
		'/dash/settings',
		'/dash/collection/:collectionSlug/settings',
		'/dash/pub/:pubSlug/settings',
		'/dash/settings/:subMode',
		'/dash/collection/:collectionSlug/settings/:subMode',
		'/dash/pub/:pubSlug/settings/:subMode',
	],
	async (req, res, next) => {
		try {
			if (!hostIsValid(req, 'community')) {
				return next();
			}
			const initialData = await getInitialData(req, { isDashboard: true });
			if (!initialData.scopeData.elements.activeTarget) {
				throw new NotFoundError();
			}

			if (!initialData.scopeData.activePermissions.canView) {
				throw new ForbiddenError();
			}

			const settingsData = await getSettingsData(
				initialData,
				req.params.pubSlug,
				initialData.scopeData.activePermissions.canAdmin,
				req.params.collectionSlug,
			);

			return renderToNodeStream(
				res,
				<Html
					chunkName="DashboardSettings"
					initialData={initialData}
					viewData={{ settingsData, subMode: req.params.subMode }}
					headerComponents={generateMetaComponents({
						initialData,
						title: `Settings · ${initialData.scopeData.elements.activeTarget.title ?? initialData.communityData.title}`,
						unlisted: true,
					})}
				/>,
			);
		} catch (err) {
			return handleErrors(req, res, next)(err);
		}
	},
);
