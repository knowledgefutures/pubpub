import { Router } from 'express';
import { z } from 'zod';

import { Pub } from 'server/models';
import { canViewPub } from 'server/pub/permissions';
import { canSessionUseCommunity } from 'server/requestLimits';
import { BadRequestError, ForbiddenError } from 'server/utils/errors';
import { wrap } from 'server/wrap';

import { setUserSubscriptionStatus } from '../shared/queries';

export const router = Router();

const bodySchema = z.object({
	pubId: z.string().uuid(),
	status: z.enum(['muted', 'inactive', 'active']),
	accessHash: z.string().nullish(),
});

const unwrapRequest = (req: any) => {
	const parsedBody = bodySchema.safeParse(req.body);
	if (!parsedBody.success) {
		throw new BadRequestError(parsedBody.error);
	}
	return { userId: req.user?.id as string, ...parsedBody.data };
};

router.put(
	'/api/pubs/subscriptions',
	wrap(async (req, res) => {
		const { pubId, userId, status, accessHash } = unwrapRequest(req);
		const pub = await Pub.findByPk(pubId, { attributes: ['communityId'] });
		if (
			!userId ||
			!pub ||
			!(await canSessionUseCommunity(userId, pub.communityId)) ||
			(status === 'active' && !(await canViewPub({ userId, pubId, accessHash })))
		) {
			throw new ForbiddenError();
		}
		const result = await setUserSubscriptionStatus({
			pubId,
			userId,
			status,
			setAutomatically: false,
		});
		return res.status(200).json(result);
	}),
);
