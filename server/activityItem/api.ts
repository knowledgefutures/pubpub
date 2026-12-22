import type { ActivityFilter, ActivityItemKind } from 'types';

import { Router } from 'express';
import { z } from 'zod';

import { BadRequestError, ForbiddenError } from 'server/utils/errors';
import { getScope } from 'server/utils/queryHelpers';
import { wrap } from 'server/wrap';

import { fetchActivityItems } from './fetch';

export const router = Router();

const moderationKinds: ActivityItemKind[] = ['community-ban-created', 'community-ban-retracted'];

const scopeSchema = z.object({
	communityId: z.string().uuid(),
	collectionId: z.string().uuid().nullish(),
	pubId: z.string().uuid().nullish(),
});

const unwrapRequest = (req) => {
	const { body, user } = req;
	const { offset, filters, limit } = body;
	const parsedScope = scopeSchema.safeParse(body.scope);
	if (!parsedScope.success) {
		throw new BadRequestError(parsedScope.error);
	}
	return {
		filters: filters as ActivityFilter[],
		requestedScope: parsedScope.data,
		userId: user?.id ?? null,
		offset: parseInt(offset, 10),
		limit: parseInt(limit, 10),
	};
};

export const activityItemRouter = Router().post(
	'/api/activityItems',
	wrap(async (req, res) => {
		const { requestedScope, offset, limit, userId, filters } = unwrapRequest(req);
		const {
			scope,
			activePermissions: { canView, canAdminCommunity },
		} = await getScope({ ...requestedScope, loginId: userId });

		if (!canView) {
			throw new ForbiddenError();
		}

		const excludeKinds = canAdminCommunity ? undefined : moderationKinds;
		const result = await fetchActivityItems({ limit, offset, scope, filters, excludeKinds });
		res.status(200).json(result);
	}),
);
