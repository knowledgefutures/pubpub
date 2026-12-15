import * as crypto from 'node:crypto';
import express from 'express';
import supertest from 'supertest';
import { vi } from 'vitest';

import { sequelize } from 'server/sequelize';
import { DisposableEmailError } from 'server/utils/disposableEmail';
import { modelize, setup } from 'stubstub';

import { router } from '../api';
import { decryptPayload, encryptPayload } from '../oidc.server';
import { createSessionSetToken, isKnownHost, redeemSessionSetToken } from '../sessionTransfer';

vi.hoisted(() => {
	process.env.OIDC_CLIENT_SECRET = 'test-client-secret';
});

const { buildAuthorizeUrl, provisionLocalUser } = vi.hoisted(() => ({
	buildAuthorizeUrl: vi.fn(),
	provisionLocalUser: vi.fn(),
}));

vi.mock('../oidc.server', async (importOriginal) => ({
	...(await importOriginal<typeof import('../oidc.server')>()),
	buildAuthorizeUrl,
	exchangeCode: vi.fn(async () => ({ access_token: 'at', refresh_token: 'rt' })),
	fetchUserInfo: vi.fn(async () => ({ sub: 'kf-user' })),
}));
vi.mock('../provisionLocalUser', () => ({ provisionLocalUser }));

const customDomain = `journal-${crypto.randomUUID().slice(0, 8)}.example.org`;

const models = modelize`
	User user {}
	Community community {
		domain: ${customDomain}
	}
`;

setup(beforeAll, async () => {
	// The session store creates this table outside tests.
	await sequelize.query(`CREATE TABLE IF NOT EXISTS "Sessions" (
		sid VARCHAR(36) PRIMARY KEY,
		expires TIMESTAMPTZ,
		data TEXT,
		"createdAt" TIMESTAMPTZ NOT NULL,
		"updatedAt" TIMESTAMPTZ NOT NULL
	)`);
	await models.resolve();
	provisionLocalUser.mockImplementation(async () => models.user);
	buildAuthorizeUrl.mockImplementation(async (state: string) => ({
		url: `https://auth.test/authorize?state=${state}`,
	}));
});

const app = express();
app.use((req: any, _res, next) => {
	req.session = {};
	req.logIn = (_user: unknown, cb: (err?: unknown) => void) => cb();
	next();
});
app.use(router);

const stateFor = (h: string) => encryptPayload({ v: 'verifier', h, r: '/pub/x' });

describe('isKnownHost', () => {
	it('accepts platform subdomains and community custom domains', async () => {
		expect(await isKnownHost('demo.pubpub.org')).toBe(true);
		expect(await isKnownHost('demo.duqduq.org')).toBe(true);
		expect(await isKnownHost(customDomain)).toBe(true);
	});

	it('rejects other hosts', async () => {
		expect(await isKnownHost('elsewhere.example.com')).toBe(false);
		expect(await isKnownHost('elsewhere.example.com/.pubpub.org')).toBe(false);
		expect(await isKnownHost('')).toBe(false);
		expect(await isKnownHost(undefined)).toBe(false);
	});
});

describe('session-set tokens', () => {
	const data = { u: 'user-id', r: '/', s: null, rt: 'refresh' };

	it('redeems once, on its own host', async () => {
		const token = createSessionSetToken(customDomain, data);
		expect(await redeemSessionSetToken(token, 'elsewhere.example.com')).toEqual({
			ok: false,
			reason: 'invalid',
		});
		expect(await redeemSessionSetToken(token, customDomain)).toEqual({ ok: true, data });
		expect(await redeemSessionSetToken(token, customDomain)).toEqual({
			ok: false,
			reason: 'used',
		});
	});

	it('expires', async () => {
		const token = createSessionSetToken(customDomain, data);
		const later = Date.now() + 31_000;
		vi.spyOn(Date, 'now').mockReturnValue(later);
		try {
			expect(await redeemSessionSetToken(token, customDomain)).toEqual({
				ok: false,
				reason: 'expired',
			});
		} finally {
			vi.mocked(Date.now).mockRestore();
		}
	});

	it('rejects a token without a host or nonce', async () => {
		const token = encryptPayload({ ...data, exp: Date.now() + 10_000 });
		expect(await redeemSessionSetToken(token, customDomain)).toEqual({
			ok: false,
			reason: 'invalid',
		});
	});
});

describe('login routes', () => {
	it('drops an unknown return host from the login state', async () => {
		await supertest(app).get('/auth/login').set('Host', 'elsewhere.example.com');
		const state = buildAuthorizeUrl.mock.lastCall![0];
		expect(decryptPayload(state).h).toBeUndefined();
	});

	it('keeps a known return host in the login state', async () => {
		await supertest(app).get('/auth/login').set('Host', customDomain);
		const state = buildAuthorizeUrl.mock.lastCall![0];
		expect(decryptPayload(state).h).toBe(customDomain);
	});

	it('refuses to sign in a new user with a disposable email address', async () => {
		provisionLocalUser.mockRejectedValueOnce(new DisposableEmailError());
		const res = await supertest(app)
			.get('/auth/callback')
			.query({ code: 'c', state: stateFor('demo.pubpub.org') });
		expect(res.status).toBe(400);
		expect(res.text).toBe('Please sign up with a permanent email address.');
	});

	it('never sends a session token to an unknown host', async () => {
		const res = await supertest(app)
			.get('/auth/callback')
			.query({ code: 'c', state: stateFor('elsewhere.example.com') });
		expect(res.status).toBe(302);
		expect(res.headers.location).toBe('/pub/x');
	});

	it('hands a custom domain a token only it can use, once', async () => {
		const res = await supertest(app)
			.get('/auth/callback')
			.query({ code: 'c', state: stateFor(customDomain) });
		const location = new URL(res.headers.location);
		expect(location.host).toBe(customDomain);
		expect(location.pathname).toBe('/auth/session-set');
		const token = location.searchParams.get('token')!;

		const elsewhere = await supertest(app)
			.get('/auth/session-set')
			.set('Host', 'elsewhere.example.com')
			.query({ token });
		expect(elsewhere.status).toBe(400);

		const first = await supertest(app)
			.get('/auth/session-set')
			.set('Host', customDomain)
			.query({ token });
		expect(first.status).toBe(302);
		expect(first.headers.location).toBe('/pub/x');

		const replay = await supertest(app)
			.get('/auth/session-set')
			.set('Host', customDomain)
			.query({ token });
		expect(replay.status).toBe(400);
	});
});
