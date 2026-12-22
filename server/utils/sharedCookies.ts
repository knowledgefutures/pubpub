import type { Request, Response } from 'express';

import { isDuqDuq } from 'utils/environment';

import { getPublicHost } from './publicHost';

/** The domain that all of the platform's hosts used to share cookies on. */
export const getSharedCookieDomain = (req: Request): string | undefined => {
	const domain = isDuqDuq() ? '.duqduq.org' : '.pubpub.org';
	return getPublicHost(req).endsWith(domain) ? domain : undefined;
};

/** Removes the copy of a cookie that every host of the platform receives. */
export const expireSharedCookie = (req: Request, res: Response, name: string) => {
	const domain = getSharedCookieDomain(req);
	if (domain) {
		res.clearCookie(name, { domain, path: '/' });
	}
};
