import type { LookupAddress } from 'node:dns';
import type { IncomingMessage } from 'node:http';

import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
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
		['::', 96],
		['::ffff:0:0', 96],
		['64:ff9b::', 96],
		['64:ff9b:1::', 48],
		['100::', 64],
		['2001::', 32],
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

const headersObject = (init?: HeadersInit) => {
	const out: Record<string, string> = { 'user-agent': 'PubPub (+https://pubpub.org)' };
	new Headers(init).forEach((value, name) => {
		out[name] = value;
	});
	return out;
};

const notAllowed = () => new BadRequestError(new Error('Address not allowed'));

type Lookup = (hostname: string) => Promise<LookupAddress[]>;

const systemLookup: Lookup = (hostname) =>
	dns.promises.lookup(hostname, { all: true, verbatim: true });

type FetcherOptions = {
	/** Which resolved addresses may be connected to. */
	isAllowedAddress?: (address: string) => boolean;
	lookup?: Lookup;
};

/** Fetches that connect only to addresses that were checked, so a second lookup can't swap them. */
export const createPublicFetcher = ({
	isAllowedAddress = isPublicAddress,
	lookup = systemLookup,
}: FetcherOptions = {}) => {
	const resolve = async (host: string) => {
		if (isIP(host)) {
			if (!isAllowedAddress(host)) throw notAllowed();
			return [{ address: host, family: isIP(host) }];
		}
		let addresses: LookupAddress[];
		try {
			addresses = await lookup(host);
		} catch {
			throw new BadRequestError(new Error('Could not resolve host'));
		}
		if (!addresses.length || !addresses.every(({ address }) => isAllowedAddress(address))) {
			throw notAllowed();
		}
		return addresses;
	};

	const parse = (input: string | URL, protocols: string[]) => {
		let url: URL;
		try {
			url = new URL(input);
		} catch {
			throw new BadRequestError(new Error('Invalid URL'));
		}
		if (!protocols.includes(url.protocol) || url.username || url.password) {
			throw new BadRequestError(new Error('URL not allowed'));
		}
		return url;
	};

	/** One request, no redirects followed, connected to a checked address. */
	const request = async (url: URL, init: RequestInit = {}) => {
		const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
		const [first] = await resolve(host);
		const client = url.protocol === 'https:' ? https : http;
		return new Promise<IncomingMessage>((resolvePromise, reject) => {
			const req = client.request(
				url,
				{
					method: init.method ?? 'GET',
					headers: headersObject(init.headers),
					// The checked address, never a fresh lookup.
					lookup: (_hostname, options, callback) =>
						options.all
							? (callback as any)(null, [first])
							: callback(null, first.address, first.family),
					signal: init.signal ?? undefined,
				},
				resolvePromise,
			);
			req.on('error', reject);
			req.end();
		});
	};

	/** Reads the whole body, up to `maxBytes`. */
	const readBody = async (message: IncomingMessage, maxBytes: number) => {
		if (Number(message.headers['content-length'] ?? 0) > maxBytes) {
			message.destroy();
			throw new BadRequestError(new Error('File too large'));
		}
		const chunks: Buffer[] = [];
		let size = 0;
		for await (const chunk of message) {
			size += chunk.length;
			if (size > maxBytes) {
				message.destroy();
				throw new BadRequestError(new Error('File too large'));
			}
			chunks.push(chunk);
		}
		return Buffer.concat(chunks);
	};

	const toResponse = (url: URL, message: IncomingMessage, bytes: Buffer) => {
		const headers = new Headers();
		for (const [name, value] of Object.entries(message.headers)) {
			if (Array.isArray(value)) value.forEach((v) => headers.append(name, v));
			else if (value !== undefined) headers.set(name, value);
		}
		const status = message.statusCode ?? 502;
		const body = [204, 205, 304].includes(status) ? null : (bytes as unknown as BodyInit);
		const response = new Response(body, { status, headers });
		return Object.defineProperty(response, 'url', { value: url.href });
	};

	const follow = async (
		input: string | URL,
		init: RequestInit,
		protocols: string[],
		redirectsLeft: number,
	): Promise<{ url: URL; message: IncomingMessage }> => {
		const url = parse(input, protocols);
		const message = await request(url, init);
		const location = message.headers.location;
		const status = message.statusCode ?? 0;
		if (status < 300 || status >= 400 || !location) {
			return { url, message };
		}
		message.destroy();
		if (redirectsLeft <= 0) {
			throw new BadRequestError(new Error('Too many redirects'));
		}
		return follow(new URL(location, url), init, protocols, redirectsLeft - 1);
	};

	/**
	 * Fetches a public http(s) URL, checking each redirect target the same way. The body is read
	 * before this returns, within `maxBytes` and `timeoutMs`.
	 */
	const fetchPublicUrl = async (
		input: string | URL,
		{
			maxBytes = 5 * 1024 * 1024,
			timeoutMs = 15_000,
			...init
		}: Pick<RequestInit, 'method' | 'headers'> & {
			maxBytes?: number;
			timeoutMs?: number;
		} = {},
		redirectsLeft = 5,
	) => {
		const { url, message } = await follow(
			input,
			{ ...init, signal: AbortSignal.timeout(timeoutMs) },
			['http:', 'https:'],
			redirectsLeft,
		);
		return toResponse(url, message, await readBody(message, maxBytes));
	};

	/** Downloads a public https file within size and time limits, with its content type. */
	const downloadPublicFile = async (
		input: string | URL,
		{
			maxBytes,
			timeoutMs,
			maxRedirects = 3,
			headers = {},
		}: {
			maxBytes: number;
			timeoutMs: number;
			maxRedirects?: number;
			headers?: Record<string, string>;
		},
	) => {
		const signal = AbortSignal.timeout(timeoutMs);
		const { message } = await follow(input, { signal, headers }, ['https:'], maxRedirects);
		if (message.statusCode !== 200) {
			message.destroy();
			throw new BadRequestError(new Error('Download failed'));
		}
		return {
			body: await readBody(message, maxBytes),
			contentType: message.headers['content-type'] ?? null,
		};
	};

	/** Downloads a public https file within size and time limits. */
	const fetchPublicFile = async (
		input: string | URL,
		options: { maxBytes: number; timeoutMs: number; maxRedirects?: number },
	) => (await downloadPublicFile(input, options)).body;

	/** Parses an http(s) URL and checks that every address its host resolves to is allowed. */
	const assertPublicUrl = async (input: string | URL) => {
		const url = parse(input, ['http:', 'https:']);
		await resolve(url.hostname.replace(/^\[(.*)\]$/, '$1'));
		return url;
	};

	return { fetchPublicUrl, fetchPublicFile, downloadPublicFile, assertPublicUrl };
};

export const { fetchPublicUrl, fetchPublicFile, assertPublicUrl } = createPublicFetcher();
