import type { BrowserContext, Route } from 'playwright-core';

import { assertPublicUrl } from 'server/utils/publicFetch';

// The paged.js polyfill is loaded from the CDN. Pin a known-good version.
export const PAGEDJS_POLYFILL = 'https://unpkg.com/pagedjs@0.4.3/dist/paged.polyfill.js';

type PageResponse = Awaited<ReturnType<Route['fetch']>>;

const followRedirects = async (
	context: BrowserContext,
	headers: Record<string, string>,
	response: PageResponse,
	url: string,
	redirectsLeft = 5,
): Promise<PageResponse> => {
	const { location } = response.headers();
	if (response.status() < 300 || response.status() >= 400 || !location) {
		return response;
	}
	if (redirectsLeft <= 0) {
		throw new Error('Too many redirects');
	}
	const next = new URL(location, url).toString();
	await assertPublicUrl(next);
	const nextResponse = await context.request.get(next, { headers, maxRedirects: 0 });
	return followRedirects(context, headers, nextResponse, next, redirectsLeft - 1);
};

const loadFromPublicAddress = async (context: BrowserContext, route: Route) => {
	const request = route.request();
	await assertPublicUrl(request.url());
	const first = await route.fetch({ maxRedirects: 0 });
	const response = await followRedirects(context, request.headers(), first, request.url());
	return route.fulfill({ response });
};

/** Pages in this context load only from public addresses, on every redirect too. */
export const allowPublicRequestsOnly = (context: BrowserContext) =>
	context.route('**/*', (route) =>
		loadFromPublicAddress(context, route).catch(() => route.abort().catch(() => {})),
	);

const scriptPolicy = `<meta http-equiv="Content-Security-Policy" content="script-src ${PAGEDJS_POLYFILL}; object-src 'none'; base-uri 'none'">`;

/** Adds a policy to the document: the paged.js polyfill is the only script that may run. */
export const withScriptPolicy = (html: string) =>
	/<head[^>]*>/i.test(html)
		? html.replace(/<head[^>]*>/i, (head) => head + scriptPolicy)
		: scriptPolicy + html;
