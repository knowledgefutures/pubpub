import { Router } from 'express';
import { z } from 'zod';

import { subscribeToMailchimp } from './queries';

export const router = Router();

router.post('/api/subscribe', (req, res) => {
	const email = z.string().email().safeParse(req.body.email);
	if (!email.success) {
		return res.status(400).json('Invalid email');
	}
	return subscribeToMailchimp(email.data)
		.then(() => {
			return res.status(200).json(true);
		})
		.catch((err) => {
			console.error('Error in postSubscribe: ', err);
			return res.status(500).json(err.message);
		});
});
