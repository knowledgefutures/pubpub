import { Router } from 'express';

import { sendServicesInquiryEmail } from 'server/utils/email/communityServices';
import { ForbiddenError } from 'server/utils/errors';
import { wrap } from 'server/wrap';

export const router = Router();

router.post(
	'/api/communityServices',
	wrap(async (req, res) => {
		if (!req.user?.id) {
			throw new ForbiddenError();
		}
		sendServicesInquiryEmail(req.body);
		return res.status(201).json({ ok: true });
	}),
);
