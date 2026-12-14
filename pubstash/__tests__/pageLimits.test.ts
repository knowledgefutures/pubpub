import type { AddressInfo } from 'node:net';

import { existsSync } from 'node:fs';
import http from 'node:http';
import { type Browser, chromium } from 'playwright-core';
import { vi } from 'vitest';

import * as publicFetch from 'server/utils/publicFetch';

import { allowPublicRequestsOnly, withScriptPolicy } from '../pageLimits';

const chromiumPath =
	process.env.CHROMIUM_PATH ??
	(process.platform === 'darwin'
		? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
		: '/usr/bin/chromium');

describe('withScriptPolicy', () => {
	it('puts the policy first in the head', () => {
		const html = withScriptPolicy('<html lang="en"><head><title>t</title></head></html>');
		expect(html).toMatch(/^<html lang="en"><head><meta http-equiv="Content-Security-Policy"/);
	});

	it('still adds the policy to a document without a head', () => {
		expect(withScriptPolicy('<p>hi</p>')).toMatch(
			/^<meta http-equiv="Content-Security-Policy"/,
		);
	});
});

describe.skipIf(!existsSync(chromiumPath))('a page being printed', () => {
	let browser: Browser;
	let server: http.Server;
	let requests: string[];
	let local: string;

	beforeAll(async () => {
		browser = await chromium.launch({
			executablePath: chromiumPath,
			headless: true,
			args: ['--no-sandbox'],
		});
		server = http.createServer((req, res) => {
			requests.push(req.url ?? '');
			res.writeHead(200, { 'content-type': 'text/html' });
			res.end('<p>internal</p>');
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	}, 30_000);

	beforeEach(() => {
		requests = [];
	});

	afterAll(async () => {
		await browser?.close();
		server?.close();
	});

	const open = async (body: string) => {
		const context = await browser.newContext({ serviceWorkers: 'block' });
		await allowPublicRequestsOnly(context);
		const page = await context.newPage();
		await page.setContent(withScriptPolicy(`<html><head></head><body>${body}</body></html>`), {
			waitUntil: 'load',
		});
		return page;
	};

	it('does not load from a private address', async () => {
		const page = await open(
			`<iframe src="${local}/frame"></iframe><img src="${local}/img"><link rel="stylesheet" href="${local}/css">`,
		);
		await page.evaluate((url) => fetch(url, { mode: 'no-cors' }).catch(() => null), local);
		expect(requests).toEqual([]);
		await page.context().close();
	}, 30_000);

	it('does not follow a redirect to a private address', async () => {
		const redirector = http.createServer((_req, res) => {
			res.writeHead(302, { location: `${local}/redirected` });
			res.end();
		});
		await new Promise<void>((resolve) => redirector.listen(0, '127.0.0.1', resolve));
		const { port } = redirector.address() as AddressInfo;
		const assertPublicUrl = publicFetch.assertPublicUrl;
		const spy = vi.spyOn(publicFetch, 'assertPublicUrl').mockImplementation(async (input) => {
			const url = new URL(input);
			return url.port === String(port) ? url : assertPublicUrl(input);
		});
		const page = await open(`<iframe src="http://127.0.0.1:${port}/"></iframe>`);
		expect(spy).toHaveBeenCalledTimes(2);
		expect(requests).toEqual([]);
		await page.context().close();
		spy.mockRestore();
		redirector.close();
	}, 30_000);

	it('does not run script from the document', async () => {
		const page = await open(
			'<script>window.ranInline = true</script><img src="data:," onerror="window.ranHandler = true">',
		);
		const ran = await page.evaluate(() => [
			(window as any).ranInline === true,
			(window as any).ranHandler === true,
		]);
		expect(ran).toEqual([false, false]);
		await page.context().close();
	}, 30_000);
});
