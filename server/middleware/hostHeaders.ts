import type { RequestHandler } from 'express';

// The edge sends custom-domain traffic to this host, with the real one in Communityhostname.
const CUSTOM_DOMAIN_HOST = /^custom-domain-\d+\.(pubpub|duqduq)\.org(:\d+)?$/i;
const HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const PLATFORM_HOST = /(^|\.)(pubpub|duqduq)\.org$/i;

/** Keeps Communityhostname only where the edge sets it; `localhost` is set by the app itself. */
export const hostHeadersMiddleware = ({
	isProduction,
}: {
	isProduction: boolean;
}): RequestHandler => {
	return (req, res, next) => {
		delete req.headers.localhost;
		if (isProduction) {
			const viaCustomDomain = CUSTOM_DOMAIN_HOST.test(req.headers.host ?? '');
			if (viaCustomDomain) res.vary('Communityhostname');
			const customDomain = String(req.headers.communityhostname);
			const isCustomDomain = HOSTNAME.test(customDomain) && !PLATFORM_HOST.test(customDomain);
			if (!viaCustomDomain || !isCustomDomain) {
				delete req.headers.communityhostname;
			}
		}
		next();
	};
};
