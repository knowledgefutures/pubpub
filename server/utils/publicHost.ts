import type { Request } from 'express';

import { isDuqDuq } from 'utils/environment';

/** The host in the visitor's address bar, without a port. */
export const getPublicHost = (req: Request): string => {
	const host = String(req.headers.communityhostname || req.hostname).toLowerCase();
	// Fastly and the hostname middleware map duqduq.org to pubpub.org.
	return isDuqDuq() ? host.replace('pubpub.org', 'duqduq.org') : host;
};

/** The host the browser keeps its cookies for. In development that is not the public host. */
export const getSessionHost = (req: Request): string => {
	const [devHost] = String(req.headers.localhost ?? '').split(':');
	return devHost || getPublicHost(req);
};
