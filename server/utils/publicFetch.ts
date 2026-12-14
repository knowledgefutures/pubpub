import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

import { BadRequestError } from 'server/utils/errors';

const blockedIpv4 = new BlockList();
const blockedIpv6 = new BlockList();

(
	[
		['0.0.0.0', 8],
		['10.0.0.0', 8],
		['100.64.0.0', 10],
		['127.0.0.0', 8],
		['169.254.0.0', 16],
		['172.16.0.0', 12],
		['192.0.0.0', 24],
		['192.0.2.0', 24],
		['192.168.0.0', 16],
		['198.18.0.0', 15],
		['198.51.100.0', 24],
		['203.0.113.0', 24],
		['224.0.0.0', 4],
		['240.0.0.0', 4],
	] as const
).forEach(([address, prefix]) => blockedIpv4.addSubnet(address, prefix, 'ipv4'));

(
	[
		['::', 128],
		['::1', 128],
		['::ffff:0:0', 96],
		['64:ff9b::', 96],
		['100::', 64],
		['2001:db8::', 32],
		['2002::', 16],
		['fc00::', 7],
		['fe80::', 10],
		['fec0::', 10],
		['ff00::', 8],
	] as const
).forEach(([address, prefix]) => blockedIpv6.addSubnet(address, prefix, 'ipv6'));

export const isPublicAddress = (address: string) => {
	const family = isIP(address);
	if (family === 4) return !blockedIpv4.check(address, 'ipv4');
	if (family === 6) return !blockedIpv6.check(address, 'ipv6');
	return false;
};

/** Parses an http(s) URL and checks that every address its host resolves to is public. */
export const assertPublicUrl = async (input: string | URL) => {
	let url: URL;
	try {
		url = new URL(input);
	} catch {
		throw new BadRequestError(new Error('Invalid URL'));
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') {
		throw new BadRequestError(new Error('Only http and https URLs are allowed'));
	}
	const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
	let addresses: { address: string }[];
	try {
		addresses = await lookup(host, { all: true, verbatim: true });
	} catch {
		throw new BadRequestError(new Error('Could not resolve host'));
	}
	if (!addresses.length || !addresses.every(({ address }) => isPublicAddress(address))) {
		throw new BadRequestError(new Error('Address not allowed'));
	}
	return url;
};

/** Fetches a public http(s) URL, checking each redirect target the same way. */
export const fetchPublicUrl = async (
	input: string | URL,
	init: Omit<RequestInit, 'redirect'> = {},
	redirectsLeft = 5,
): Promise<Response> => {
	const url = await assertPublicUrl(input);
	const response = await fetch(url, { ...init, redirect: 'manual' });
	const location = response.headers.get('location');
	if (response.status < 300 || response.status >= 400 || !location) {
		return response;
	}
	await response.body?.cancel();
	if (redirectsLeft <= 0) {
		throw new BadRequestError(new Error('Too many redirects'));
	}
	return fetchPublicUrl(new URL(location, url), init, redirectsLeft - 1);
};
