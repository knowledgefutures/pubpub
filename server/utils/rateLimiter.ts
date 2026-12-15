import type { NextFunction, Request, Response } from 'express';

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
		add: (key: string, now: number) => windows.set(key, [...recent(key, now), now]),
	};
};

/** The address that connected to our proxy (the last X-Forwarded-For entry), else to us */
export const clientIp = (req: Request) =>
	String(req.headers['x-forwarded-for'] ?? '')
		.split(',')
		.pop()
		?.trim() || req.socket.remoteAddress;

/** Limits requests per user when logged in and per IP always, counting only allowed ones */
export const createRateLimiter = (limits: {
	perUser: RateLimiterOptions;
	perIp: RateLimiterOptions;
}) => {
	const checks = [
		{ keyOf: (req: Request) => req.user?.id, bucket: createSlidingWindow(limits.perUser) },
		{ keyOf: clientIp, bucket: createSlidingWindow(limits.perIp) },
	];

	return (req: Request, res: Response, next: NextFunction) => {
		const now = Date.now();
		const keyed = checks.flatMap(({ keyOf, bucket }) => {
			const key = keyOf(req);
			return key ? [{ key, bucket }] : [];
		});
		if (keyed.some(({ key, bucket }) => bucket.isFull(key, now))) {
			return res.status(429).json({ error: 'Too many requests. Please try again later.' });
		}
		for (const { key, bucket } of keyed) {
			bucket.add(key, now);
		}
		return next();
	};
};
