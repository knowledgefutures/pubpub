import type { NextFunction, Request, Response } from 'express';

import { isIP } from 'node:net';

type RateLimiterOptions = {
	maxRequests: number;
	windowMs: number;
};

// sliding window of request times per key
const createSlidingWindow = ({ maxRequests, windowMs }: RateLimiterOptions) => {
	const windows = new Map<string, number[]>();

	const recent = (key: string, now: number) => {
		const timestamps = (windows.get(key) ?? []).filter((t) => now - t < windowMs);
		if (timestamps.length === 0) {
			windows.delete(key);
		} else {
			windows.set(key, timestamps);
		}
		return timestamps;
	};

	const cleanupInterval = setInterval(() => {
		const now = Date.now();
		for (const key of windows.keys()) {
			recent(key, now);
		}
	}, windowMs * 2);
	cleanupInterval.unref();

	return {
		isFull: (key: string, now: number) => recent(key, now).length >= maxRequests,
		add: (key: string, now: number, cost = 1) =>
			windows.set(key, [
				...recent(key, now),
				...Array.from({ length: Math.min(cost, maxRequests) }, () => now),
			]),
		remove: (key: string, time: number) => {
			const timestamps = windows.get(key) ?? [];
			const index = timestamps.indexOf(time);
			if (index !== -1) timestamps.splice(index, 1);
		},
	};
};

/** The /64 network of an IPv6 address, which is usually one visitor; IPv4 as it is */
const visitorNetwork = (address: string) => {
	if (isIP(address) === 4) {
		return address;
	}
	const [head, tail] = address.toLowerCase().split('::');
	const start = head ? head.split(':') : [];
	const end = tail ? tail.split(':') : [];
	const zeros = new Array(Math.max(0, 8 - start.length - end.length)).fill('0');
	const groups = [...start, ...zeros, ...end].slice(0, 4);
	return `${groups.map((group) => parseInt(group, 16).toString(16)).join(':')}::/64`;
};

/** The visitor's address from Cloudflare, else the last X-Forwarded-For entry, else the socket's */
export const clientIp = (req: Request) => {
	const visitor = String(req.headers['cf-connecting-ip'] ?? '').trim();
	if (isIP(visitor)) {
		return visitorNetwork(visitor);
	}
	return (
		String(req.headers['x-forwarded-for'] ?? '')
			.split(',')
			.pop()
			?.trim() || req.socket.remoteAddress
	);
};

type KeyedCheck = {
	keyOf: (req: Request) => string | undefined;
	bucket: ReturnType<typeof createSlidingWindow>;
};

const createLimiter = (
	checks: KeyedCheck[],
	{
		isCounted,
		costOf,
	}: { isCounted?: (res: Response) => boolean; costOf?: (req: Request) => number } = {},
) => {
	return (req: Request, res: Response, next: NextFunction) => {
		const now = Date.now();
		const keyed = checks.flatMap(({ keyOf, bucket }) => {
			const key = keyOf(req);
			return key ? [{ key, bucket }] : [];
		});
		if (keyed.some(({ key, bucket }) => bucket.isFull(key, now))) {
			return res.status(429).json({ error: 'Too many requests. Please try again later.' });
		}
		const cost = costOf?.(req) ?? 1;
		for (const { key, bucket } of keyed) {
			bucket.add(key, now, cost);
		}
		if (isCounted) {
			res.on('finish', () => {
				if (isCounted(res)) return;
				for (const { key, bucket } of keyed) {
					bucket.remove(key, now);
				}
			});
		}
		return next();
	};
};

/** Limits requests per user when logged in and per IP always, counting only allowed ones */
export const createRateLimiter = (limits: {
	perUser: RateLimiterOptions;
	perIp: RateLimiterOptions;
	/** How many requests a request counts as */
	costOf?: (req: Request) => number;
}) => {
	return createLimiter(
		[
			{ keyOf: (req) => req.user?.id, bucket: createSlidingWindow(limits.perUser) },
			{ keyOf: clientIp, bucket: createSlidingWindow(limits.perIp) },
		],
		{ costOf: limits.costOf },
	);
};

/** Limits logins per email and per IP, counting only refused ones */
export const createLoginLimiter = (limits: {
	perEmail: RateLimiterOptions;
	perIp: RateLimiterOptions;
}) => {
	const emailOf = (req: Request) =>
		String(req.body?.email ?? '')
			.trim()
			.slice(0, 320)
			.toLowerCase();
	return createLimiter(
		[
			{ keyOf: emailOf, bucket: createSlidingWindow(limits.perEmail) },
			{ keyOf: clientIp, bucket: createSlidingWindow(limits.perIp) },
		],
		{ isCounted: (res) => res.statusCode >= 400 && res.statusCode < 500 },
	);
};
