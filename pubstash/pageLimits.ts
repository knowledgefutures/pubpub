import type { BrowserContext, Route } from 'playwright-core';

import { assertPublicUrl } from 'server/utils/publicFetch';

// The paged.js polyfill is loaded from the CDN. Pin a known-good version.
export const PAGEDJS_POLYFILL = 'https://unpkg.com/pagedjs@0.4.3/dist/paged.polyfill.js';

const MAX_REDIRECTS = 5;

const loadFromPublicAddress = async (context: BrowserContext, route: Route) => {
	const request = route.request();
	let url = request.url();
	await assertPublicUrl(url);
	let response = await route.fetch({ maxRedirects: 0 });
	for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
		const { location } = response.headers();
		if (response.status() < 300 || response.status() >= 400 || !location) {
			return route.fulfill({ response });
		}
		url = new URL(location, url).toString();
		await assertPublicUrl(url);
		response = await context.request.get(url, {
			headers: request.headers(),
			maxRedirects: 0,
		});
	}
	throw new Error('Too many redirects');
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
