import type { RequestHandler } from 'express';

import { isAppHost } from 'server/kf/sessionTransfer';

const DASHBOARD_PATH = /^\/dash(\/|$)/i;

/** Pubs can be embedded elsewhere; the app's own host and dashboards cannot. */
export const frameHeadersMiddleware = (): RequestHandler => (req, res, next) => {
	if (isAppHost(req) || DASHBOARD_PATH.test(req.path)) {
		res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
	}
	next();
};
