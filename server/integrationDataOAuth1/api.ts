import { Router } from 'express';

import { ForbiddenError } from 'server/utils/errors';
import { wrap } from 'server/wrap';

import { destroyIntegrationDataOAuth1 } from './queries';

export const router = Router();

router.delete(
	'/api/integrationDataOAuth1',
	wrap(async (req, res) => {
		if (!req.user?.id) {
			throw new ForbiddenError();
		}
		await destroyIntegrationDataOAuth1(req.body.id, req.user.id);
		return res.status(201).json(req.body.id);
	}),
);
