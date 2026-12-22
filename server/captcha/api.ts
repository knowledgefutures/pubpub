import { Router } from 'express';

import { createCaptchaChallenge } from 'server/utils/captcha';

export const router = Router();

router.get('/api/captcha/challenge', async (_req, res) => {
	try {
		const challenge = await createCaptchaChallenge();
		// never store this
		res.setHeader('Cache-Control', 'no-store');
		return res.status(200).json(challenge);
	} catch (err) {
		console.error('[captcha] challenge generation failed:', err);
		return res.status(503).json({ error: 'Challenge generation failed' });
	}
});
