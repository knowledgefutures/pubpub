import { Router } from 'express';
import { z } from 'zod';

import { canUserSeeThread } from 'server/thread/queries';
import { BadRequestError, ForbiddenError } from 'server/utils/errors';
import { wrap } from 'server/wrap';

import { setUserSubscriptionStatus } from '../shared/queries';

export const router = Router();

const bodySchema = z.object({
	threadId: z.string().uuid(),
	status: z.enum(['muted', 'inactive', 'active']),
});

const unwrapRequest = (req: any) => {
	const parsedBody = bodySchema.safeParse(req.body);
	if (!parsedBody.success) {
		throw new BadRequestError(parsedBody.error);
	}
	return { userId: req.user?.id as string, ...parsedBody.data };
};

router.put(
	'/api/threads/subscriptions',
	wrap(async (req, res) => {
		const { threadId, userId, status } = unwrapRequest(req);
		if (userId && (await canUserSeeThread({ userId, threadId }))) {
			const result = await setUserSubscriptionStatus({
				threadId,
				userId,
				status,
				setAutomatically: false,
			});
			return res.status(200).json(result);
		}
		throw new ForbiddenError();
	}),
);
