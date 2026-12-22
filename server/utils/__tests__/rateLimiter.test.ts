import type { NextFunction, Request, Response } from 'express';

import express from 'express';
import supertest from 'supertest';
import { vi } from 'vitest';

import { clientIp, createLoginLimiter, createRateLimiter } from '../rateLimiter';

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

	it('counts a request as several when it costs more', () => {
		const limiter = createRateLimiter({
			...limits,
			costOf: (req) => (req.user ? 5 : 1),
		});
		expect(statusOf(limiter, request({ forwardedFor: '1.1.1.1' }))).toBe(200);
		expect(statusOf(limiter, request({ userId: 'u', forwardedFor: '1.1.1.1' }))).toBe(200);
		expect(statusOf(limiter, request({ forwardedFor: '1.1.1.1' }))).toBe(429);
		expect(statusOf(limiter, request({ userId: 'u', forwardedFor: '1.1.1.2' }))).toBe(429);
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

	it("prefers the visitor's address from Cloudflare", () => {
		const from = (visitor: string) => {
			const req = request({ forwardedFor: '2.2.2.2' });
			req.headers['cf-connecting-ip'] = visitor;
			return clientIp(req);
		};
		expect(from('3.3.3.3')).toBe('3.3.3.3');
		expect(from('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
		expect(from('2001:DB8:1:0002::9')).toBe('2001:db8:1:2::/64');
		expect(from('2001:db8::1')).toBe('2001:db8:0:0::/64');
		expect(from('not an address')).toBe('2.2.2.2');
	});

	it('falls back to the socket address', () => {
		expect(clientIp(request({}))).toBe('10.0.0.1');
	});
});

describe('createLoginLimiter', () => {
	const createApp = () => {
		const app = express();
		app.use(express.json());
		const loginLimits = {
			perEmail: { maxRequests: 2, windowMs: 60_000 },
			perIp: { maxRequests: 3, windowMs: 60_000 },
		};
		app.post('/', createLoginLimiter(loginLimits), (req, res) => {
			res.sendStatus(req.body.status);
		});
		return async (email: string, status: number, forwardedFor = '1.1.1.1') =>
			(
				await supertest(app)
					.post('/')
					.set('X-Forwarded-For', forwardedFor)
					.send({ email, status })
			).status;
	};

	it('limits refused logins per email, across addresses', async () => {
		const send = createApp();
		expect(await send('a@example.org', 401, '1.1.1.1')).toBe(401);
		expect(await send(' A@example.org', 401, '1.1.1.2')).toBe(401);
		expect(await send('a@example.org', 201, '1.1.1.3')).toBe(429);
		expect(await send('b@example.org', 201, '1.1.1.3')).toBe(201);
	});

	it('keeps only the start of a long email', async () => {
		const send = createApp();
		const start = 'a'.repeat(320);
		expect(await send(`${start}1`, 401, '1.1.1.1')).toBe(401);
		expect(await send(`${start}2`, 401, '1.1.1.2')).toBe(401);
		expect(await send(`${start}3`, 401, '1.1.1.3')).toBe(429);
	});

	it('limits refused logins per address', async () => {
		const send = createApp();
		for (const email of ['a', 'b', 'c']) {
			// biome-ignore lint/performance/noAwaitInLoops: in order
			expect(await send(email, 401)).toBe(401);
		}
		expect(await send('d', 401)).toBe(429);
	});

	it('does not count logins that succeed', async () => {
		const send = createApp();
		for (let i = 0; i < 5; i++) {
			// biome-ignore lint/performance/noAwaitInLoops: in order
			expect(await send('a@example.org', 201)).toBe(201);
		}
	});
});
