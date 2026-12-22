import type { Request, Response } from 'express';

import { escapeHtml } from 'utils/sanitizeHtml';

import { redirectUncached } from './redirectUncached';

/** Sends a signed-out visitor to log in and back to this page, once. */
export const redirectToLogin = (req: Request, res: Response) => {
	const { pathname, searchParams } = new URL(req.originalUrl, 'https://base.invalid');
	const hasReturned = searchParams.has('login');
	searchParams.set('login', '1');
	const params = new URLSearchParams({ redirect: `${pathname}?${searchParams}` });
	const loginUrl = `/login?${params}`;
	if (hasReturned) {
		return res
			.status(401)
			.send(`Please <a href="${escapeHtml(loginUrl)}">log in</a> to continue.`);
	}
	return redirectUncached(res, loginUrl);
};
