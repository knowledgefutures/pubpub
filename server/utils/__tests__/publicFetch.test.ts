import type { AddressInfo } from 'net';

import http from 'http';
import { vi } from 'vitest';

import {
	assertPublicUrl,
	createPublicFetcher,
	fetchPublicFile,
	isPublicAddress,
} from 'server/utils/publicFetch';

describe('isPublicAddress', () => {
	it.each([
		'127.0.0.1',
		'10.1.2.3',
		'172.16.0.1',
		'192.168.1.1',
		'169.254.169.254',
		'100.64.0.1',
		'0.0.0.0',
		'::1',
		'::',
		'fd00::1',
		'fe80::1',
		'::ffff:127.0.0.1',
		'::ffff:169.254.169.254',
		'::127.0.0.1',
		'64:ff9b::a9fe:a9fe',
		'224.0.0.1',
		'ff02::1',
		'not-an-ip',
	])('rejects %s', (address) => {
		expect(isPublicAddress(address)).toBe(false);
	});

	it.each(['93.184.216.34', '2606:4700::1111'])('accepts %s', (address) => {
		expect(isPublicAddress(address)).toBe(true);
	});
});

describe('assertPublicUrl', () => {
	it.each([
		'ftp://93.184.216.34/',
		'file:///etc/hosts',
		'http://localhost/',
		'http://127.0.0.1/',
		'http://0x7f000001/',
		'http://[::1]/',
		'http://[::ffff:127.0.0.1]/',
		'not a url',
	])('rejects %s', async (url) => {
		await expect(assertPublicUrl(url)).rejects.toThrow();
	});

	it('accepts a public address', async () => {
		await expect(assertPublicUrl('https://93.184.216.34/x')).resolves.toBeInstanceOf(URL);
	});
});

describe('public fetcher', () => {
	let server: http.Server;
	let base: string;
	const hits: string[] = [];
	const closed: string[] = [];

	beforeAll(async () => {
		server = http.createServer((req, res) => {
			hits.push(req.url ?? '');
			if (req.url === '/to-private') {
				res.writeHead(302, { location: 'http://10.0.0.1/secret' });
				res.end();
			} else if (req.url === '/to-ok') {
				res.writeHead(301, { location: '/ok' });
				res.end();
			} else if (req.url?.startsWith('/loop')) {
				res.writeHead(302, { location: `/loop${hits.length}` });
				res.end();
			} else if (req.url === '/endless') {
				const timer = setInterval(() => res.write(Buffer.alloc(1024)), 1);
				res.on('close', () => {
					clearInterval(timer);
					closed.push('/endless');
				});
			} else if (req.url === '/stalled') {
				res.write('a');
			} else if (req.url === '/cut-off') {
				res.writeHead(200, { 'content-length': '10' });
				res.write('a', () => res.destroy());
			} else if (req.url === '/agent') {
				res.end(req.headers['user-agent']);
			} else if (req.url === '/big') {
				res.end(Buffer.alloc(2048));
			} else {
				res.end('ok');
			}
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		base = `http://pinned.test:${(server.address() as AddressInfo).port}`;
	});

	afterAll(() => new Promise((resolve) => server.close(resolve)));

	// Resolves every name to the local test server, and allows only that address.
	const lookup = vi.fn(async () => [{ address: '127.0.0.1', family: 4 }]);
	const fetcher = createPublicFetcher({
		isAllowedAddress: (address) => address === '127.0.0.1',
		lookup,
	});

	it('connects to the address it checked', async () => {
		const response = await fetcher.fetchPublicUrl(`${base}/ok`);
		expect(await response.text()).toBe('ok');
		expect(lookup).toHaveBeenCalledWith('pinned.test');
	});

	it('refuses a redirect to an address it does not allow', async () => {
		await expect(fetcher.fetchPublicUrl(`${base}/to-private`)).rejects.toThrow();
	});

	it('follows a redirect to an allowed address', async () => {
		const response = await fetcher.fetchPublicUrl(`${base}/to-ok`);
		expect(await response.text()).toBe('ok');
		expect(response.url).toBe(`${base}/ok`);
	});

	it('says who is asking unless the caller does', async () => {
		const agentFor = async (headers?: Record<string, string>) =>
			(await fetcher.fetchPublicUrl(`${base}/agent`, { headers })).text();
		expect(await agentFor()).toBe('PubPub (+https://pubpub.org)');
		expect(await agentFor({ 'User-Agent': 'Mine/1.0' })).toBe('Mine/1.0');
	});

	it('stops reading a body over the size limit', async () => {
		await expect(
			fetcher.fetchPublicUrl(`${base}/endless`, { maxBytes: 10_000 }),
		).rejects.toThrow(/too large/);
		await vi.waitFor(() => expect(closed).toContain('/endless'));
		await expect(fetcher.fetchPublicUrl(`${base}/big`, { maxBytes: 100 })).rejects.toThrow(
			/too large/,
		);
	});

	it('gives up on a body that does not finish', async () => {
		await expect(
			fetcher.fetchPublicUrl(`${base}/stalled`, { timeoutMs: 200 }),
		).rejects.toThrow();
		await expect(fetcher.fetchPublicUrl(`${base}/cut-off`)).rejects.toThrow();
	});

	it('stops after too many redirects', async () => {
		await expect(fetcher.fetchPublicUrl(`${base}/loop`, {}, 3)).rejects.toThrow(/redirects/);
	});

	it('downloads files only over https, within the size cap', async () => {
		await expect(
			fetcher.fetchPublicFile(`${base}/ok`, { maxBytes: 100, timeoutMs: 1000 }),
		).rejects.toThrow();
		await expect(
			fetchPublicFile('file:///etc/hosts', { maxBytes: 100, timeoutMs: 1000 }),
		).rejects.toThrow();
		await expect(
			fetchPublicFile('https://127.0.0.1/', { maxBytes: 100, timeoutMs: 1000 }),
		).rejects.toThrow(/not allowed/);
		await expect(
			fetchPublicFile('https://[::ffff:169.254.169.254]/', {
				maxBytes: 100,
				timeoutMs: 1000,
			}),
		).rejects.toThrow(/not allowed/);
	});
});
