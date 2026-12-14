import { vi } from 'vitest';

import { assertPublicUrl, fetchPublicUrl, isPublicAddress } from 'server/utils/publicFetch';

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

describe('fetchPublicUrl', () => {
	it('refuses a redirect to an internal address', async () => {
		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(
				new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }),
			);
		await expect(fetchPublicUrl('https://93.184.216.34/')).rejects.toThrow();
		expect(fetchSpy).toHaveBeenCalledOnce();
		expect(fetchSpy.mock.calls[0][1]?.redirect).toBe('manual');
		fetchSpy.mockRestore();
	});

	it('follows a redirect to a public address', async () => {
		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(
				new Response(null, {
					status: 301,
					headers: { location: 'https://93.184.216.35/' },
				}),
			)
			.mockResolvedValueOnce(new Response('ok'));
		const response = await fetchPublicUrl('https://93.184.216.34/');
		expect(await response.text()).toBe('ok');
		expect(fetchSpy).toHaveBeenCalledTimes(2);
		fetchSpy.mockRestore();
	});
});
