import type { AddressInfo } from 'node:net';

import { execFileSync } from 'node:child_process';
import dgram from 'node:dgram';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { type Browser, chromium } from 'playwright-core';
import { vi } from 'vitest';

import { createPublicFetcher, isPublicAddress } from 'server/utils/publicFetch';

import {
	fetchPageRequests,
	launchOptions,
	newPageContext,
	requestLimits,
	shouldFetch,
	withScriptPolicy,
} from '../pageLimits';

const chromiumPath =
	process.env.CHROMIUM_PATH ??
	(process.platform === 'darwin'
		? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
		: '/usr/bin/chromium');

const png = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
	'base64',
);

const testCertificate = () => {
	try {
		const dir = mkdtempSync(path.join(os.tmpdir(), 'pubstash-test-'));
		const [key, cert] = [path.join(dir, 'key.pem'), path.join(dir, 'cert.pem')];
		execFileSync(
			'openssl',
			[
				'req',
				'-x509',
				'-newkey',
				'rsa:2048',
				'-nodes',
				'-days',
				'1',
				'-subj',
				'/CN=redirector.test',
			].concat([
				'-addext',
				'subjectAltName=DNS:redirector.test',
				'-keyout',
				key,
				'-out',
				cert,
			]),
			{ stdio: 'ignore' },
		);
		return { key: readFileSync(key), cert: readFileSync(cert) };
	} catch {
		return null;
	}
};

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

describe('shouldFetch', () => {
	it.each([
		['https://assets.pubpub.org/a.png', 'GET', 'image'],
		['https://assets.pubpub.org/fonts.css', 'GET', 'stylesheet'],
		['https://assets.pubpub.org/fonts.css', 'GET', 'xhr'],
		['https://unpkg.com/pagedjs@0.4.3/dist/paged.polyfill.js', 'GET', 'script'],
	])('fetches %s for a %s %s', (url, method, resourceType) => {
		expect(shouldFetch({ url, method, resourceType })).toBe(true);
	});

	it.each([
		['http://assets.pubpub.org/a.png', 'GET', 'image'],
		['http://169.254.169.254/latest/meta-data/', 'GET', 'image'],
		['file:///etc/hosts', 'GET', 'image'],
		['ftp://example.com/a', 'GET', 'other'],
		['https://example.com/', 'GET', 'document'],
		['https://example.com/ping', 'POST', 'ping'],
		['not a url', 'GET', 'image'],
	])('refuses %s for a %s %s', (url, method, resourceType) => {
		expect(shouldFetch({ url, method, resourceType })).toBe(false);
	});
});

describe.skipIf(!existsSync(chromiumPath))('a page being printed', () => {
	let browser: Browser;
	let server: http.Server;
	let hits: string[];
	let local: string;

	beforeAll(async () => {
		browser = await chromium.launch(launchOptions(chromiumPath));
		server = http.createServer((req, res) => {
			hits.push(req.url ?? '');
			res.writeHead(200, { 'content-type': 'text/html' });
			res.end('<p>internal</p>');
		});
		server.on('upgrade', (req, socket) => {
			hits.push(req.url ?? '');
			socket.destroy();
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	}, 30_000);

	beforeEach(() => {
		hits = [];
	});

	afterAll(async () => {
		await browser?.close();
		server?.close();
	}, 30_000);

	const open = async (body: string, fetcher?: Parameters<typeof newPageContext>[1]) => {
		const context = await newPageContext(browser, fetcher);
		const page = await context.newPage();
		await page.setContent(withScriptPolicy(`<html><head></head><body>${body}</body></html>`), {
			waitUntil: 'load',
		});
		return page;
	};

	const loadedImages = (page: Awaited<ReturnType<typeof open>>) =>
		page.$$eval('img', (images) =>
			images.filter((img) => img.naturalWidth > 0).map((img) => img.id),
		);

	it('loads nothing from local, private or file addresses', async () => {
		const { port } = server.address() as AddressInfo;
		const page = await open(
			[
				`<img id="a" src="${local}/img">`,
				`<img id="b" src="https://127.0.0.1:${port}/img">`,
				`<img id="c" src="https://[::ffff:127.0.0.1]:${port}/img">`,
				'<img id="d" src="http://169.254.169.254/latest/meta-data/">',
				'<img id="e" src="https://169.254.169.254/latest/meta-data/">',
				'<img id="f" src="file:///etc/hosts">',
				`<iframe src="${local}/frame"></iframe>`,
				`<link rel="stylesheet" href="${local}/css">`,
			].join(''),
		);
		await page.evaluate((url) => fetch(url, { mode: 'no-cors' }).catch(() => null), local);
		expect(hits).toEqual([]);
		expect(await loadedImages(page)).toEqual([]);
		await page.context().close();
	}, 30_000);

	it('answers https requests with what pubstash downloads', async () => {
		const downloadPublicFile = vi.fn(async () => ({ body: png, contentType: 'image/png' }));
		const page = await open('<img id="a" src="https://images.test/a.png">', {
			downloadPublicFile,
		});
		expect(await loadedImages(page)).toEqual(['a']);
		expect(downloadPublicFile).toHaveBeenCalledWith(
			'https://images.test/a.png',
			expect.objectContaining({ maxBytes: requestLimits.fileBytes }),
		);
		await page.context().close();
	}, 30_000);

	it('stops fetching after the request limit', async () => {
		const downloadPublicFile = vi.fn(async () => ({ body: png, contentType: 'image/png' }));
		const context = await browser.newContext();
		await fetchPageRequests(context, { downloadPublicFile }, { ...requestLimits, count: 2 });
		const page = await context.newPage();
		await page.setContent(
			'<img id="a" src="https://images.test/a.png"><img id="b" src="https://images.test/b.png"><img id="c" src="https://images.test/c.png">',
			{ waitUntil: 'load' },
		);
		expect(downloadPublicFile).toHaveBeenCalledTimes(2);
		expect(await loadedImages(page)).toHaveLength(2);
		await context.close();
	}, 30_000);

	it('opens no WebSockets', async () => {
		const page = await open('');
		await page.evaluate(
			(url) =>
				new Promise((resolve) => {
					const ws = new WebSocket(url);
					ws.onclose = resolve;
					ws.onerror = resolve;
				}),
			local.replace('http:', 'ws:'),
		);
		expect(hits).toEqual([]);
		await page.context().close();
	}, 30_000);

	it('sends no WebRTC traffic', async () => {
		const socket = dgram.createSocket('udp4');
		let packets = 0;
		socket.on('message', () => {
			packets += 1;
		});
		await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve));
		const page = await open('');
		await page.evaluate(async (stun) => {
			const connection = new RTCPeerConnection({ iceServers: [{ urls: stun }] });
			connection.createDataChannel('x');
			await connection.setLocalDescription(await connection.createOffer());
			await new Promise((resolve) => setTimeout(resolve, 1500));
			connection.close();
		}, `stun:127.0.0.1:${socket.address().port}`);
		expect(packets).toBe(0);
		socket.close();
		await page.context().close();
	}, 30_000);

	it('fails what it does not answer', async () => {
		const context = await browser.newContext();
		const page = await context.newPage();
		await page.goto(`${local}/direct`).catch(() => null);
		expect(hits).toEqual([]);
		await context.close();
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

const certificate = existsSync(chromiumPath) ? testCertificate() : null;

describe.skipIf(!certificate)('a redirect from an https address', () => {
	let browser: Browser;
	let redirector: https.Server;
	let plain: http.Server;
	let privateServer: https.Server;
	let hits: string[];
	let loaded: string[];
	let trusted: typeof https.globalAgent.options.ca;

	const listen = async (server: http.Server | https.Server, host: string) => {
		await new Promise<void>((resolve) => server.listen(0, host, resolve));
		return (server.address() as AddressInfo).port;
	};

	// The test redirector's address, and public ones.
	const fetcher = createPublicFetcher({
		isAllowedAddress: (address) => address === '127.0.0.1' || isPublicAddress(address),
		lookup: async (host) =>
			host === 'redirector.test'
				? [{ address: '127.0.0.1', family: 4 }]
				: [
						{ address: '::1', family: 6 },
						{ address: '127.0.0.1', family: 4 },
					],
	});

	beforeAll(async () => {
		trusted = https.globalAgent.options.ca;
		https.globalAgent.options.ca = certificate!.cert;
		hits = [];
		const record = (req: http.IncomingMessage, res: http.ServerResponse) => {
			hits.push(req.url ?? '');
			res.writeHead(200, { 'content-type': 'image/png' });
			res.end(png);
		};
		plain = http.createServer(record);
		privateServer = https.createServer(certificate!, record);
		const plainPort = await listen(plain, '127.0.0.1');
		const privatePort = await listen(privateServer, '::1');
		const targets: Record<string, string> = {
			'/to-http': `http://redirector.test:${plainPort}/png`,
			'/to-loopback': `https://[::1]:${privatePort}/png`,
			'/to-localhost': `https://localhost:${privatePort}/png`,
			'/to-metadata': 'https://169.254.169.254/latest/meta-data/',
			'/to-public': '/png',
		};
		redirector = https.createServer(certificate!, (req, res) => {
			if (req.url === '/png') {
				res.writeHead(200, { 'content-type': 'image/png' });
				res.end(png);
				return;
			}
			res.writeHead(302, { location: targets[req.url ?? ''] });
			res.end();
		});
		const port = await listen(redirector, '127.0.0.1');
		browser = await chromium.launch(launchOptions(chromiumPath));
		const context = await newPageContext(browser, fetcher);
		const page = await context.newPage();
		await page.setContent(
			Object.keys(targets)
				.map(
					(target) =>
						`<img id="${target.slice(1)}" src="https://redirector.test:${port}${target}">`,
				)
				.join(''),
			{ waitUntil: 'load' },
		);
		loaded = await page.$$eval('img', (images) =>
			images.filter((img) => img.naturalWidth > 0).map((img) => img.id),
		);
	}, 30_000);

	afterAll(async () => {
		https.globalAgent.options.ca = trusted;
		await browser?.close();
		[redirector, plain, privateServer].forEach((server) => server?.close());
	}, 30_000);

	it('is followed to a public https address', () => {
		expect(loaded).toEqual(['to-public']);
	});

	it('is not followed to http, loopback, or the metadata address', () => {
		expect(hits).toEqual([]);
	});
});
