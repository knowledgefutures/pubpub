import type { NextFunction, Request, Response } from 'express';

import { vi } from 'vitest';

import { clientIp, createRateLimiter } from '../rateLimiter';

const request = ({ userId, forwardedFor }: { userId?: string; forwardedFor?: string }) =>
	({
		user: userId ? { id: userId } : undefined,
		headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {},
		socket: { remoteAddress: '10.0.0.1' },
	}) as unknown as Request;

const statusOf = (limiter: ReturnType<typeof createRateLimiter>, req: Request) => {
	let status = 200;
	const res = {
		status: (code: number) => {
			status = code;
			return res;
		},
		json: () => res,
	} as unknown as Response;
	limiter(req, res, vi.fn() as NextFunction);
	return status;
};

const limits = {
	perUser: { maxRequests: 2, windowMs: 1000 },
	perIp: { maxRequests: 3, windowMs: 1000 },
};

afterEach(() => {
	vi.useRealTimers();
});

describe('createRateLimiter', () => {
	it('limits a user across addresses', () => {
		const limiter = createRateLimiter(limits);
		expect(statusOf(limiter, request({ userId: 'u', forwardedFor: '1.1.1.1' }))).toBe(200);
		expect(statusOf(limiter, request({ userId: 'u', forwardedFor: '1.1.1.2' }))).toBe(200);
		expect(statusOf(limiter, request({ userId: 'u', forwardedFor: '1.1.1.3' }))).toBe(429);
		expect(statusOf(limiter, request({ userId: 'v', forwardedFor: '1.1.1.4' }))).toBe(200);
	});

	it('limits an address across users and logged-out requests', () => {
		const limiter = createRateLimiter(limits);
		expect(statusOf(limiter, request({ forwardedFor: '1.1.1.1' }))).toBe(200);
		expect(statusOf(limiter, request({ userId: 'u', forwardedFor: '1.1.1.1' }))).toBe(200);
		expect(statusOf(limiter, request({ userId: 'v', forwardedFor: '1.1.1.1' }))).toBe(200);
		expect(statusOf(limiter, request({ userId: 'w', forwardedFor: '1.1.1.1' }))).toBe(429);
		expect(statusOf(limiter, request({ forwardedFor: '1.1.1.1' }))).toBe(429);
		expect(statusOf(limiter, request({ forwardedFor: '1.1.1.2' }))).toBe(200);
	});

	it('does not count refused requests', () => {
		const limiter = createRateLimiter(limits);
		statusOf(limiter, request({ userId: 'u', forwardedFor: '1.1.1.1' }));
		statusOf(limiter, request({ userId: 'u', forwardedFor: '1.1.1.1' }));
		expect(statusOf(limiter, request({ userId: 'u', forwardedFor: '1.1.1.1' }))).toBe(429);
		expect(statusOf(limiter, request({ forwardedFor: '1.1.1.1' }))).toBe(200);
	});

	it('lets requests through again once the window has passed', () => {
		vi.useFakeTimers();
		const limiter = createRateLimiter(limits);
		statusOf(limiter, request({ userId: 'u' }));
		vi.advanceTimersByTime(600);
		statusOf(limiter, request({ userId: 'u' }));
		expect(statusOf(limiter, request({ userId: 'u' }))).toBe(429);
		vi.advanceTimersByTime(500);
		expect(statusOf(limiter, request({ userId: 'u' }))).toBe(200);
		expect(statusOf(limiter, request({ userId: 'u' }))).toBe(429);
	});
});

describe('clientIp', () => {
	it('uses the address the proxy added, not ones the client sent', () => {
		expect(clientIp(request({ forwardedFor: '6.6.6.6, 2.2.2.2' }))).toBe('2.2.2.2');
		expect(clientIp(request({ forwardedFor: '2.2.2.2' }))).toBe('2.2.2.2');
	});

	it('falls back to the socket address', () => {
		expect(clientIp(request({}))).toBe('10.0.0.1');
	});
});
