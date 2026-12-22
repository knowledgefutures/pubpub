import { Router } from 'express';
import { z } from 'zod';

import { BadRequestError, ForbiddenError } from 'server/utils/errors';
import { wrap } from 'server/wrap';

import { canSetCustomScript } from './permissions';
import { setCustomScriptForCommunity } from './queries';

export const router = Router();

const customScriptBodySchema = z.object({
	communityId: z.string().uuid(),
	type: z.enum(['css', 'js']),
	content: z.string(),
});

router.post(
	'/api/customScripts',
	wrap(async (req, res) => {
		const parsedBody = customScriptBodySchema.safeParse(req.body);
		if (!parsedBody.success) {
			throw new BadRequestError(parsedBody.error);
		}
		const { communityId, content, type } = parsedBody.data;
		const userId = req.user?.id;
		if (await canSetCustomScript({ communityId, userId, type })) {
			await setCustomScriptForCommunity(communityId, type, content);
			return res.status(200).json({});
		}
		throw new ForbiddenError();
	}),
);
