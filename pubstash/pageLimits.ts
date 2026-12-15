import type { Browser, BrowserContext, LaunchOptions } from 'playwright-core';

import { createPublicFetcher } from 'server/utils/publicFetch';

// The paged.js polyfill is loaded from the CDN. Pin a known-good version.
export const PAGEDJS_POLYFILL = 'https://unpkg.com/pagedjs@0.4.3/dist/paged.polyfill.js';

// paged.js loads every font in the export's fonts.css, about 950 files.
export const requestLimits = {
	count: 2500,
	parallel: 16,
	fileBytes: 30_000_000,
	totalBytes: 300_000_000,
	timeoutMs: 30_000,
};

/** Chromium reaches nothing itself: requests pubstash doesn't answer go to a proxy that isn't there. */
export const launchOptions = (executablePath: string): LaunchOptions => ({
	executablePath,
	headless: true,
	// Docker's default seccomp profile blocks the namespaces Chromium's sandbox needs.
	chromiumSandbox: false,
	proxy: { server: 'http://127.0.0.1:9' },
	args: [
		'--disable-dev-shm-usage', // write shared-memory to /tmp instead of /dev/shm
		'--disable-gpu',
		'--webrtc-ip-handling-policy=disable_non_proxied_udp',
		'--host-resolver-rules=MAP * ~NOTFOUND',
	],
});

type PageRequest = { url: string; method: string; resourceType: string };

/** Whether pubstash fetches a request for the page. Everything else is refused. */
export const shouldFetch = ({ url, method, resourceType }: PageRequest) => {
	try {
		return (
			method === 'GET' && resourceType !== 'document' && new URL(url).protocol === 'https:'
		);
	} catch {
		return false;
	}
};

type Downloader = Pick<ReturnType<typeof createPublicFetcher>, 'downloadPublicFile'>;

/** Answers the page's requests with files pubstash downloads from public https addresses. */
export const fetchPageRequests = async (
	context: BrowserContext,
	fetcher: Downloader = createPublicFetcher(),
	limits = requestLimits,
) => {
	let count = 0;
	let bytes = 0;
	let active = 0;
	let closed = false;
	const waiting: (() => void)[] = [];

	context.on('close', () => {
		closed = true;
	});
	await context.routeWebSocket(/.*/, (ws) => ws.close());
	await context.route('**/*', async (route) => {
		const request = route.request();
		count += 1;
		const allowed =
			count <= limits.count &&
			bytes < limits.totalBytes &&
			shouldFetch({
				url: request.url(),
				method: request.method(),
				resourceType: request.resourceType(),
			});
		if (!allowed) {
			return route.abort('blockedbyclient').catch(() => {});
		}
		while (active >= limits.parallel) {
			// biome-ignore lint/performance/noAwaitInLoops: waits for a free slot
			await new Promise<void>((resolve) => waiting.push(resolve));
		}
		active += 1;
		try {
			if (closed) {
				throw new Error('Page closed');
			}
			const { accept } = request.headers();
			const { body, contentType } = await fetcher.downloadPublicFile(request.url(), {
				maxBytes: limits.fileBytes,
				timeoutMs: limits.timeoutMs,
				headers: accept ? { accept } : {},
			});
			bytes += body.length;
			if (bytes > limits.totalBytes) {
				throw new Error('Too much to load');
			}
			await route.fulfill({
				status: 200,
				body,
				headers: {
					...(contentType && { 'content-type': contentType }),
					// Fetched without credentials, so the page may read it.
					'access-control-allow-origin': '*',
				},
			});
		} catch {
			await route.abort('blockedbyclient').catch(() => {});
		} finally {
			active -= 1;
			waiting.shift()?.();
		}
	});
};

/** A context whose pages load only what pubstash fetches for them. */
export const newPageContext = async (browser: Browser, fetcher?: Downloader) => {
	const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
	await fetchPageRequests(context, fetcher);
	return context;
};

const scriptPolicy = `<meta http-equiv="Content-Security-Policy" content="script-src ${PAGEDJS_POLYFILL}; object-src 'none'; base-uri 'none'">`;

/** Adds a policy to the document: the paged.js polyfill is the only script that may run. */
export const withScriptPolicy = (html: string) =>
	/<head[^>]*>/i.test(html)
		? html.replace(/<head[^>]*>/i, (head) => head + scriptPolicy)
		: scriptPolicy + html;
