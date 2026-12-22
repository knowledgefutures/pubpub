import * as crypto from 'node:crypto';
import cookieParser from 'cookie-parser';
import express from 'express';
import supertest from 'supertest';
import { vi } from 'vitest';

import { upsertSpamTag } from 'server/spamTag/userQueries';
import { DisposableEmailError } from 'server/utils/disposableEmail';
import { modelize, setup } from 'stubstub';

import { router } from '../api';
import { APP_URL, decryptPayload, encryptPayload } from '../oidc.server';
import { getKfSessionTokens, setKfSessionTokens } from '../sessionCheck';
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
	User superadmin {
		isSuperAdmin: true
	}
	User restrictedUser {}
	Community community {
		domain: ${customDomain}
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
	provisionLocalUser.mockImplementation(async () => models.user);
	buildAuthorizeUrl.mockImplementation(async (state: string) => ({
		url: `https://auth.test/authorize?state=${state}`,
	}));
});

const appHost = new URL(APP_URL).host;

const app = express();
app.use(cookieParser());
let lastSession: any;
let savedBeforeResponse: any;
app.use((req: any, res, next) => {
	savedBeforeResponse = undefined;
	req.session = lastSession = {
		save: (cb: () => void) => {
			savedBeforeResponse = res.headersSent ? undefined : { ...req.session };
			cb();
		},
	};
	req.logIn = (_user: unknown, cb: (err?: unknown) => void) => cb();
	next();
});
app.use(router);

/** Follows a login from `host` to the app host, keeping each host's cookies apart. */
const startLoginOn = async (host: string, path = '/auth/login?return_to=%2Fpub%2Fx') => {
	const hostAgent = supertest.agent(app);
	const onHost = (url: string) => hostAgent.get(url).set('Host', host);
	const start = await onHost(path).expect(302);
	const agent = supertest.agent(app);
	const { pathname, search } = new URL(start.headers.location);
	await agent.get(`${pathname}${search}`).set('Host', appHost).expect(302);
	return { onHost, agent, state: buildAuthorizeUrl.mock.lastCall![0] as string };
};

/** A browser that started a login for `host`, and the state it was sent off with */
const startLogin = async (host: string | undefined, returnTo = '/pub/x') => {
	const agent = supertest.agent(app);
	await agent
		.get('/auth/login')
		.set('Host', appHost)
		.query({ host, return_to: returnTo })
		.expect(302);
	return { agent, state: buildAuthorizeUrl.mock.lastCall![0] as string };
};

const finishLogin = async (host: string, returnTo?: string) => {
	const { agent, state } = await startLogin(host, returnTo);
	return agent.get('/auth/callback').query({ code: 'c', state });
};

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

	it("carries a session's own tokens", () => {
		const req = { session: {} } as any;
		expect(getKfSessionTokens(req)).toEqual({});
		setKfSessionTokens(req, { refreshToken: 'refresh', kfSessionId: 'kf-session' });
		expect(getKfSessionTokens(req)).toEqual({
			refreshToken: 'refresh',
			kfSessionId: 'kf-session',
		});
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
	it('starts every login on the app host', async () => {
		const res = await supertest(app)
			.get('/auth/login')
			.query({ return_to: '/pub/x' })
			.set('Host', customDomain);
		const location = new URL(res.headers.location);
		expect(location.origin).toBe(new URL(APP_URL).origin);
		expect(location.pathname).toBe('/auth/login');
		expect(Object.fromEntries(location.searchParams)).toEqual({
			return_to: '/pub/x',
			host: customDomain,
			mark: expect.stringMatching(/^[\w-]{43}$/),
		});
		expect(res.headers['cache-control']).toContain('no-store');
	});

	it('starts directly on the app host', async () => {
		const res = await supertest(app).get('/auth/login').set('Host', new URL(APP_URL).host);
		expect(res.headers.location).toMatch(/^https:\/\/auth\.test\//);
	});

	it('drops an unknown return host from the login state', async () => {
		const { state } = await startLogin('elsewhere.example.com');
		expect(decryptPayload(state).h).toBeUndefined();
	});

	it('keeps a known return host in the login state', async () => {
		const { state } = await startLogin(customDomain);
		expect(decryptPayload(state).h).toBe(customDomain);
	});

	it('returns only to a path', async () => {
		const { state } = await startLogin('demo.pubpub.org', '/\\elsewhere.example/x');
		expect(decryptPayload(state).r).toBe('/');
	});

	it('refuses to sign in a new user with a disposable email address', async () => {
		provisionLocalUser.mockRejectedValueOnce(new DisposableEmailError());
		const res = await finishLogin('demo.pubpub.org');
		expect(res.status).toBe(400);
		expect(res.text).toBe('Please sign up with a permanent email address.');
	});

	it('refuses to sign in a restricted user', async () => {
		const { restrictedUser } = models;
		await upsertSpamTag({
			userId: restrictedUser.id,
			status: 'confirmed-spam',
			skipKfAuthSync: true,
		});
		provisionLocalUser.mockResolvedValueOnce(restrictedUser);
		const res = await finishLogin('demo.pubpub.org');
		expect(res.status).toBe(403);
	});

	it('saves the session before it sends the browser on', async () => {
		const { agent, state } = await startLogin(undefined);
		await agent.get('/auth/callback').query({ code: 'c', state }).expect(302);
		expect(getKfSessionTokens({ session: savedBeforeResponse } as any).refreshToken).toBe('rt');
	});

	it('starts over, once, when another browser started the login', async () => {
		const { state } = await startLogin(undefined);
		const other = supertest.agent(app);
		const res = await other.get('/auth/callback').query({ code: 'c', state });
		expect(res.headers.location).toBe('/auth/login?return_to=%2Fpub%2Fx&again=1');
		expect(provisionLocalUser).not.toHaveBeenCalled();

		await other.get(res.headers.location).set('Host', appHost).expect(302);
		const secondState = buildAuthorizeUrl.mock.lastCall![0];
		await supertest(app)
			.get('/auth/callback')
			.query({ code: 'c', state: secondState })
			.expect(400);
		const done = await other.get('/auth/callback').query({ code: 'c', state: secondState });
		expect(done.headers.location).toBe('/pub/x');
	});

	it('retries a login from an earlier version once', async () => {
		const state = encryptPayload({ v: 'verifier', h: 'demo.pubpub.org', r: '/pub/x' });
		const agent = supertest.agent(app);
		const callback = () => agent.get('/auth/callback').query({ code: 'c', state });
		const res = await callback().expect(302);
		expect(res.headers.location).toMatch(/^https?:\/\/demo\.pubpub\.org\/auth\/login\?/);
		await callback().expect(400);
	});

	it('starts over when the login took too long', async () => {
		const { agent, state } = await startLogin(undefined);
		vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * 60_000);
		try {
			const res = await agent.get('/auth/callback').query({ code: 'c', state });
			expect(res.headers.location).toMatch(/^\/auth\/login\?/);
		} finally {
			vi.mocked(Date.now).mockRestore();
		}
	});

	it('finishes logins started in several tabs', async () => {
		const { agent, state } = await startLogin(undefined);
		await agent.get('/auth/login').set('Host', appHost).query({ return_to: '/pub/y' });
		const res = await agent.get('/auth/callback').query({ code: 'c', state });
		expect(res.headers.location).toBe('/pub/x');
	});

	it('never sends a session token to an unknown host', async () => {
		const res = await finishLogin('elsewhere.example.com');
		expect(res.status).toBe(302);
		expect(res.headers.location).toBe('/pub/x');
	});

	it('signs superadmins in on a custom domain like anyone else', async () => {
		provisionLocalUser.mockResolvedValueOnce(models.superadmin);
		const res = await finishLogin(customDomain);
		const location = new URL(res.headers.location);
		expect(location.host).toBe(customDomain);
		expect(location.pathname).toBe('/auth/session-set');
	});

	it('hands a custom domain a token only it can use, once', async () => {
		const { onHost, agent, state } = await startLoginOn(customDomain);
		const res = await agent.get('/auth/callback').query({ code: 'c', state });
		const location = new URL(res.headers.location);
		expect(location.host).toBe(customDomain);
		expect(location.pathname).toBe('/auth/session-set');
		const token = location.searchParams.get('token')!;

		const elsewhere = await supertest(app)
			.get('/auth/session-set')
			.set('Host', 'elsewhere.example.com')
			.query({ token });
		expect(elsewhere.status).toBe(400);

		const first = await onHost('/auth/session-set').query({ token });
		expect(first.status).toBe(302);
		expect(first.headers.location).toBe('/pub/x');
		expect(getKfSessionTokens({ session: savedBeforeResponse } as any).refreshToken).toBe('rt');

		const replay = await onHost('/auth/session-set').query({ token });
		expect(replay.status).toBe(400);
	});

	it('starts over, once, when another browser brings the token', async () => {
		const finishElsewhere = async (path?: string) => {
			const { agent, state } = await startLoginOn(customDomain, path);
			const done = await agent.get('/auth/callback').query({ code: 'c', state });
			const { pathname, search } = new URL(done.headers.location);
			return supertest(app).get(`${pathname}${search}`).set('Host', customDomain);
		};
		const res = await finishElsewhere();
		expect(res.headers.location).toBe('/auth/login?return_to=%2Fpub%2Fx&again=1');
		expect(lastSession.kfRefreshToken).toBeUndefined();
		expect((await finishElsewhere(res.headers.location)).status).toBe(400);
	});

	it('starts over on the custom domain when the state is from another browser', async () => {
		const { state } = await startLoginOn(customDomain);
		const other = await supertest(app).get('/auth/callback').query({ code: 'c', state });
		const { host, pathname, search } = new URL(other.headers.location);
		expect(host).toBe(customDomain);

		const { onHost, agent, state: next } = await startLoginOn(host, `${pathname}${search}`);
		const done = await agent.get('/auth/callback').query({ code: 'c', state: next });
		const transfer = new URL(done.headers.location);
		const res = await onHost(`${transfer.pathname}${transfer.search}`);
		expect(res.headers.location).toBe('/pub/x');
		expect(getKfSessionTokens({ session: lastSession } as any).refreshToken).toBe('rt');
	});
});
