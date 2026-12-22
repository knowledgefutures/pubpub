import * as crypto from 'node:crypto';
import { vi } from 'vitest';

import { env } from 'server/env';
import {
	ActivityItem,
	Community,
	Member,
	Page,
	Pub,
	User,
	UserNotification,
	UserSubscription,
} from 'server/models';
import { sequelize } from 'server/sequelize';
import { upsertSpamTag } from 'server/spamTag/userQueries';
import { login, modelize, setup, teardown } from 'stubstub';
import { getPPLic } from 'utils/caching/getHashedUserId';
import { setEnvironment } from 'utils/environment';

import { SESSION_COOKIE } from '../sessionGuards';

const { introspectRefreshToken } = vi.hoisted(() => ({ introspectRefreshToken: vi.fn() }));

vi.mock('../../kf/oidc.server', async (importOriginal) => {
	const original = await importOriginal<typeof import('../../kf/oidc.server')>();
	return {
		...original,
		get APP_URL() {
			return process.env.APP_URL;
		},
		buildAuthorizeUrl: async (state: string) => ({
			url: `https://auth.test/authorize?state=${encodeURIComponent(state)}`,
		}),
		// The code is the user's id and the id of their session at KF Auth.
		exchangeCode: async (code: string) => {
			const [sub, sid] = code.split(' ');
			const claims = Buffer.from(JSON.stringify({ sub, sid })).toString('base64url');
			return {
				access_token: sub,
				refresh_token: `refresh ${sid}`,
				id_token: `x.${claims}.x`,
			};
		},
		fetchUserInfo: async (sub: string) => {
			const { isSuperAdmin } = (await User.findByPk(sub))!;
			return { sub, [original.OIDC_ROLE_CLAIM]: isSuperAdmin ? 'admin' : 'user' };
		},
		introspectRefreshToken,
	};
});

const www = 'www.pubpub.org';
const customDomain = `journal-${crypto.randomUUID().slice(0, 8)}.example.org`;

const models = modelize`
	User superadmin {
		isSuperAdmin: true
	}
	User member {}
	User reader {}
	User restrictedUser {}
	Community communityA {
		Member {
			permissions: "admin"
			user: member
		}
		Pub pubA {
			title: "Draft in A"
		}
	}
	Community communityB {
		Member {
			permissions: "admin"
			user: member
		}
		Collection collectionB {
			kind: "tag"
			title: "Collection in B"
			isPublic: false
		}
		Page pageB {
			title: "Page in B"
			slug: "page-in-b"
		}
		Pub pubB {
			title: "Draft in B"
		}
	}
	Community communityWithDomain {
		domain: ${customDomain}
		Member {
			permissions: "admin"
			user: member
		}
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
	await upsertSpamTag({
		userId: models.restrictedUser.id,
		status: 'unreviewed',
		skipKfAuthSync: true,
	});
});

teardown(afterAll);

beforeEach(() => {
	introspectRefreshToken.mockReset();
	introspectRefreshToken.mockResolvedValue({ active: true, sid: 'any' });
});

type Browser = Awaited<ReturnType<typeof openBrowser>>;
type Person = { id: string };

const hostOf = (community: { subdomain: string }) => `${community.subdomain}.pubpub.org`;

/** A browser whose person is signed in at KF Auth. */
const openBrowser = async (person?: Person) => ({
	agent: await login(),
	person,
	kfSessionId: crypto.randomUUID(),
});

/** Opens a page and follows its redirects, and lists every host on the way. */
const open = async ({ agent, person, kfSessionId }: Browser, host: string, path: string) => {
	const hosts = [host];
	let url = new URL(path, `https://${host}`);
	for (let i = 0; i < 10; i++) {
		// biome-ignore lint/performance/noAwaitInLoops: one page at a time
		const res = await agent.get(`${url.pathname}${url.search}`).set('Host', url.host);
		if (res.status !== 302) {
			return { res, hosts, url };
		}
		url = new URL(res.headers.location, url);
		if (url.host === 'auth.test') {
			hosts.push(url.host);
			const query = new URLSearchParams({
				code: `${person!.id} ${kfSessionId}`,
				state: url.searchParams.get('state')!,
			});
			url = new URL(`${process.env.APP_URL}/auth/callback?${query}`);
		}
		if (hosts[hosts.length - 1] !== url.host) hosts.push(url.host);
	}
	throw new Error('Too many redirects');
};

const signIn = (browser: Browser, host: string) =>
	open(browser, host, '/auth/login?return_to=/search');

const userIdOn = async ({ agent }: Pick<Browser, 'agent'>, host: string, cookie?: string) => {
	const request = agent.get('/search').set('Host', host);
	if (cookie) request.set('Cookie', cookie);
	const { text } = await request.expect(200);
	const json = text.match(/id="initial-data"[^>]*data-json="([^"]*)"/)![1];
	return JSON.parse(
		json
			.replace(/&quot;/g, '"')
			.replace(/&#x27;/g, "'")
			.replace(/&amp;/g, '&'),
	).loginData.id;
};

const cookiesFrom = (res) => [res.headers['set-cookie'] ?? []].flat() as string[];

/** The session cookie that a host set for this browser, to send elsewhere. */
const sessionCookieOn = async ({ agent }: Browser, host: string) => {
	const res = await agent.get('/api/userNotifications').set('Host', host);
	return cookiesFrom(res)
		.find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`))!
		.split(';')[0];
};

const expireKfChecks = () => {
	const later = Date.now() + 10 * 60 * 1000;
	return vi.spyOn(Date, 'now').mockReturnValue(later);
};

describe('signing in', () => {
	const kinds = ['www', 'a subdomain', 'a custom domain'] as const;
	const getHosts = () => ({
		www,
		'a subdomain': hostOf(models.communityA),
		'a custom domain': customDomain,
	});

	it.each(kinds)('on %s counts there only', async (kind) => {
		const hosts = getHosts();
		const browser = await openBrowser(models.member);
		const { url, hosts: visited } = await signIn(browser, hosts[kind]);
		expect(url.host + url.pathname).toBe(`${hosts[kind]}/search`);
		expect(visited).toContain('auth.test');
		for (const other of kinds) {
			// biome-ignore lint/performance/noAwaitInLoops: one host at a time
			const id = await userIdOn(browser, hosts[other]);
			expect(id ?? null, other).toBe(other === kind ? models.member.id : null);
		}
	});

	it('sets cookies for one host', async () => {
		const browser = await openBrowser(models.member);
		const host = hostOf(models.communityA);
		await signIn(browser, host);
		const res = await browser.agent.get('/api/userNotifications').set('Host', host);
		const session = cookiesFrom(res).find((c) => c.startsWith(SESSION_COOKIE));
		expect(session).toContain('HttpOnly');
		expect(session).toContain('SameSite=Lax');
		expect(session).not.toContain('Domain');
	});

	it('sets no cookie that the CDN takes for a signed-out visitor', async () => {
		const browser = await openBrowser(models.member);
		for (const host of Object.values(getHosts())) {
			// biome-ignore lint/performance/noAwaitInLoops: one host at a time
			const start = await browser.agent.get('/auth/login').set('Host', host).expect(302);
			expect(cookiesFrom(start).join()).toContain('login=');
			expect(cookiesFrom(start).join()).not.toContain('pp-lo');
		}
	});

	it('carries over from www to a subdomain', async () => {
		const browser = await openBrowser(models.member);
		await signIn(browser, www);
		const host = hostOf(models.communityA);
		const { hosts } = await signIn(browser, host);
		expect(hosts).toEqual([host, www, host]);
		expect(await userIdOn(browser, host)).toBe(models.member.id);
	});

	it('goes through KF Auth for a custom domain', async () => {
		const browser = await openBrowser(models.member);
		await signIn(browser, www);
		const { hosts } = await signIn(browser, customDomain);
		expect(hosts).toContain('auth.test');
		expect(await userIdOn(browser, customDomain)).toBe(models.member.id);
	});

	it('does not carry over from one community to another', async () => {
		const browser = await openBrowser(models.member);
		await signIn(browser, hostOf(models.communityA));
		const { hosts } = await signIn(browser, hostOf(models.communityB));
		expect(hosts).toContain('auth.test');
	});

	it('carries over to pages only', async () => {
		const browser = await openBrowser(models.member);
		await signIn(browser, www);
		const start = await browser.agent
			.get('/auth/login')
			.set('Host', hostOf(models.communityA))
			.expect(302);
		const { pathname, search } = new URL(start.headers.location);
		const go = (dest: string) =>
			browser.agent
				.get(`${pathname}${search}`)
				.set({ Host: www, 'Sec-Fetch-Dest': dest })
				.expect(302);
		for (const dest of ['empty', 'iframe', 'image']) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			expect(new URL((await go(dest)).headers.location).host).toBe('auth.test');
		}
		expect(new URL((await go('document')).headers.location).pathname).toBe('/auth/session-set');
	});

	it.each([
		'a subdomain',
		'a custom domain',
	] as const)('carries over from www only, not from %s', async (kind) => {
		const from = getHosts()[kind];
		const to = hostOf(models.communityB);
		const browser = await openBrowser(models.member);
		await signIn(browser, from);
		const Cookie = await sessionCookieOn(browser, from);
		const other = await openBrowser();
		const start = await other.agent.get('/auth/login').set('Host', to).expect(302);
		const { search } = new URL(start.headers.location);
		const res = await other.agent.get(`/auth/login${search}`).set({ Host: from, Cookie });
		expect(res.status).toBe(400);
		expect(res.headers.location).toBeUndefined();
	});

	it('goes through KF Auth when the session there has ended', async () => {
		const browser = await openBrowser(models.member);
		await signIn(browser, www);
		introspectRefreshToken.mockResolvedValue({ active: false });
		const clock = expireKfChecks();
		try {
			const { hosts } = await signIn(browser, hostOf(models.communityA));
			expect(hosts).toContain('auth.test');
		} finally {
			clock.mockRestore();
		}
	});

	it('does not carry over for a restricted user', async () => {
		const browser = await openBrowser(models.restrictedUser);
		await signIn(browser, www);
		await upsertSpamTag({
			userId: models.restrictedUser.id,
			status: 'confirmed-spam',
			skipKfAuthSync: true,
		});
		const { res } = await signIn(browser, hostOf(models.communityA));
		expect(res.status).toBe(403);
	});

	it('returns at once to a page of a community when signed in there', async () => {
		const browser = await openBrowser(models.member);
		const host = hostOf(models.communityA);
		await signIn(browser, host);
		const { url, hosts } = await open(browser, host, '/login?redirect=/search');
		expect(url.pathname).toBe('/search');
		expect(hosts).toEqual([host]);
	});

	it('returns at once to a page on www when signed in there', async () => {
		const browser = await openBrowser(models.member);
		await signIn(browser, www);
		const { res, hosts } = await open(browser, www, '/login?redirect=/legal/settings');
		expect(res.status).toBe(200);
		expect(hosts).toEqual([www]);
	});
});

describe('a session', () => {
	it('is worth nothing on another host', async () => {
		const browser = await openBrowser(models.member);
		const hosts = [www, hostOf(models.communityA), hostOf(models.communityB), customDomain];
		for (const host of hosts) {
			// biome-ignore lint/performance/noAwaitInLoops: one host at a time
			await signIn(browser, host);
		}
		const stranger = { agent: await login() };
		for (const from of hosts) {
			// biome-ignore lint/performance/noAwaitInLoops: one host at a time
			const cookie = await sessionCookieOn(browser, from);
			for (const to of hosts) {
				// biome-ignore lint/performance/noAwaitInLoops: one host at a time
				const id = (await userIdOn(stranger, to, cookie)) ?? null;
				expect(id, `${from} to ${to}`).toBe(from === to ? models.member.id : null);
			}
		}
	});

	it('from before sessions had a host has ended', async () => {
		const sid = crypto.randomUUID();
		const addRow = (host?: string) =>
			sequelize.query(
				`INSERT INTO "Sessions" (sid, expires, data, "createdAt", "updatedAt")
				 VALUES (:sid, NOW() + INTERVAL '1 day', :data, NOW(), NOW())
				 ON CONFLICT (sid) DO UPDATE SET data = EXCLUDED.data`,
				{
					replacements: {
						sid,
						data: JSON.stringify({
							cookie: { originalMaxAge: 86_400_000, path: '/', httpOnly: true },
							passport: { user: models.member.email },
							...(host && { host }),
						}),
					},
				},
			);
		const signature = crypto
			.createHmac('sha256', env.SESSION_SECRET ?? 'sessionsecret')
			.update(sid)
			.digest('base64')
			.replace(/=+$/, '');
		const value = encodeURIComponent(`s:${sid}.${signature}`);
		const host = hostOf(models.communityA);
		await addRow();
		const userIdWith = async (name: string, to: string) =>
			userIdOn({ agent: await login() }, to, `${name}=${value}`);
		expect(await userIdWith(SESSION_COOKIE, www)).toBeFalsy();
		expect(await userIdWith(SESSION_COOKIE, host)).toBeFalsy();
		await addRow(host);
		expect(await userIdWith('connect.sid', host)).toBeFalsy();
		expect(await userIdWith(SESSION_COOKIE, host)).toBe(models.member.id);
	});

	it('replaces the cookie that all hosts shared', async () => {
		const agent = await login();
		const request = (host: string) =>
			agent.get('/search').set({ Host: host, Cookie: 'connect.sid=old' });
		const cleared = 'Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
		expect(cookiesFrom(await request(www))).toEqual([
			`connect.sid=; ${cleared}`,
			`connect.sid=; Domain=.pubpub.org; ${cleared}`,
		]);
		expect(cookiesFrom(await request(customDomain))).toEqual([`connect.sid=; ${cleared}`]);
	});
});

describe('a session on the host of a community', () => {
	const signInOnA = async (person: Person = models.member) => {
		const browser = await openBrowser(person);
		await signIn(browser, hostOf(models.communityA));
		return browser.agent;
	};

	it('reaches no other community of the same person', async () => {
		const { communityA, communityB, collectionB, pageB, pubA, pubB, reader } = models;
		const agent = await signInOnA();
		const send = (method: string, path: string, body?: any, host = hostOf(communityA)) =>
			agent[method](path).set('Host', host).send(body);
		const inB = { communityId: communityB.id };
		const requests: [method: string, path: string, body?: any][] = [
			['put', '/api/communities', { ...inB, title: 'Changed' }],
			['post', '/api/pubs', inB],
			['put', '/api/pubs', { ...inB, pubId: pubB.id, title: 'Changed' }],
			['delete', '/api/pubs', { ...inB, pubId: pubB.id }],
			['post', '/api/pages', { ...inB, title: 'New', slug: 'new' }],
			['put', '/api/pages', { ...inB, pageId: pageB.id, title: 'Changed' }],
			['put', '/api/collections', { ...inB, id: collectionB.id, title: 'Changed' }],
			['post', '/api/collections', { ...inB, title: 'New', kind: 'tag' }],
			[
				'post',
				'/api/members',
				{ ...inB, targetUserId: reader.id, value: { permissions: 'admin' } },
			],
			['post', '/api/communityBans', { ...inB, userId: reader.id, reason: 'spam-content' }],
			['get', `/api/authTokens/community/${communityB.id}`],
			['post', '/api/export', { ...inB, pubId: pubB.id, format: 'html' }],
			['get', `/api/pubs/${pubB.id}`],
			['get', `/api/collections/${collectionB.id}`],
			['put', '/api/userSubscriptions/pub', { pubId: pubB.id, status: 'active' }],
			['post', '/api/activityItems', { scope: inB, limit: 50, offset: 0, filters: [] }],
		];
		for (const [method, path, body] of requests) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			const { status, text } = await send(method, path, body);
			expect([403, 404], `${method} ${path} gave ${status} ${text}`).toContain(status);
		}
		const [community, pub, page] = await Promise.all([
			Community.findByPk(communityB.id),
			Pub.findByPk(pubB.id),
			Page.findByPk(pageB.id),
		]);
		expect([community, pub, page].map((item) => item?.title)).not.toContain('Changed');
		expect(await Pub.count({ where: inB })).toBe(1);
		expect(await Member.count({ where: { ...inB, userId: reader.id } })).toBe(0);

		await send('put', '/api/pubs', {
			communityId: communityA.id,
			pubId: pubA.id,
			title: 'Changed',
		}).expect(200);
	});

	it('leaves www with all of them', async () => {
		const { communityA, communityB, member } = models;
		const browser = await openBrowser(member);
		await signIn(browser, www);
		for (const { id } of [communityA, communityB]) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			await browser.agent
				.put('/api/communities')
				.set('Host', www)
				.send({ communityId: id, description: 'From www' })
				.expect(200);
		}
	});

	it('lists the notifications about that community', async () => {
		const { communityA, communityB, reader, pubA, pubB } = models;
		const notify = async (community: Person, pub: Person) => {
			const item = await ActivityItem.create({
				kind: 'pub-created',
				communityId: community.id,
				pubId: pub.id,
				actorId: models.member.id,
				payload: { pub: { title: 'x' } },
			} as any);
			const subscription = await UserSubscription.create({
				userId: reader.id,
				pubId: pub.id,
				setAutomatically: true,
				status: 'active',
			} as any);
			return UserNotification.create({
				userId: reader.id,
				userSubscriptionId: subscription.id,
				activityItemId: item.id,
				isRead: false,
			} as any);
		};
		const inA = await notify(communityA, pubA);
		const inB = await notify(communityB, pubB);
		const browser = await openBrowser(reader);
		const list = async (host: string) => {
			await signIn(browser, host);
			const { body } = await browser.agent
				.get('/api/userNotifications')
				.set('Host', host)
				.expect(200);
			return body.notifications.map((n) => n.id).sort();
		};
		expect(await list(hostOf(communityA))).toEqual([inA.id]);
		expect(await list(www)).toEqual([inA.id, inB.id].sort());

		const { agent } = browser;
		await agent
			.post('/api/userNotifications')
			.set('Host', hostOf(communityA))
			.send({ userNotificationIds: [inA.id, inB.id], isRead: true })
			.expect(403);
		expect((await UserNotification.findByPk(inA.id))!.isRead).toBe(true);
		expect((await UserNotification.findByPk(inB.id))!.isRead).toBe(false);
	});

	it('leaves the account to www', async () => {
		const { member, communityA } = models;
		const agent = await signInOnA();
		const host = hostOf(communityA);
		const pages = [
			'/legal/settings',
			'/legal/%73ettings',
			`/user/${member.slug}/edit`,
			`/user/${member.slug}/%65dit`,
			'/community/create',
			'/org/some-org',
			'/auth/zotero',
		];
		for (const page of pages) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			const res = await agent.get(`${page}?x=1`).set('Host', host).expect(302);
			expect(res.headers.location).toBe(`https://${www}${page}?x=1`);
			expect(res.headers['cache-control']).toBe('private, no-store');
		}
		await agent.get('/legal/terms').set('Host', host).expect(200);
		await agent.get(`/user/${member.slug}`).set('Host', host).expect(200);
		const requests: [method: string, path: string, body?: any][] = [
			['put', '/api/users', { userId: member.id, firstName: 'New', lastName: 'Name' }],
			['put', '/api/userNotificationPreferences', { preferences: {} }],
			['get', '/api/authTokens'],
			['post', '/api/authTokens', { communityId: communityA.id, expiresAt: 'never' }],
			['get', '/api/account/deletionAudit'],
			['post', '/api/account/export', {}],
			['delete', '/api/account', {}],
			['post', '/api/communities', { title: 'New', subdomain: 'new' }],
			['get', '/api/orgs'],
			['delete', '/api/integrationDataOAuth1', {}],
		];
		for (const [method, path, body] of requests) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			const res = await agent[method](path).set('Host', host).send(body);
			expect({ path, status: res.status, error: res.body.error }).toEqual({
				path,
				status: 403,
				error: 'wrongHost',
			});
		}
		await agent
			.put('/api/users')
			.set('Host', host)
			.send({ userId: member.id, gdprConsent: true })
			.expect(201);
	});
});

describe('a staff visit', () => {
	it('stays on its host', async () => {
		const { superadmin, communityA, communityB } = models;
		const browser = await openBrowser(superadmin);
		await signIn(browser, www);
		const { body } = await browser.agent
			.post('/auth/staff-visit')
			.set('Host', www)
			.send({ community: communityA.subdomain })
			.expect(200);
		const { host, pathname } = new URL(body.url);
		await open(browser, host, pathname);
		await browser.agent.get('/api/members').set('Host', host).expect(200);

		const cookie = await sessionCookieOn(browser, host);
		const other = await login();
		await other.get('/api/members').set({ Host: host, Cookie: cookie }).expect(200);
		await other
			.get('/api/members')
			.set({ Host: hostOf(communityB), Cookie: cookie })
			.expect(403);
		await other.get('/api/communityBans').set({ Host: www, Cookie: cookie }).expect(403);
		expect(await userIdOn({ agent: other }, www, cookie)).toBeFalsy();
	});

	it('starts from a page only, in a new session', async () => {
		const { superadmin, communityA } = models;
		const browser = await openBrowser(superadmin);
		const host = hostOf(communityA);
		await signIn(browser, www);
		await signIn(browser, host);
		const earlier = await sessionCookieOn(browser, host);
		await browser.agent
			.post('/auth/staff-visit')
			.set('Host', www)
			.send({ community: communityA.subdomain })
			.expect(200);

		const start = await browser.agent.get('/auth/login').set('Host', host).expect(302);
		const { pathname, search } = new URL(start.headers.location);
		for (const dest of ['empty', 'iframe']) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			const { headers } = await browser.agent
				.get(`${pathname}${search}`)
				.set({ Host: www, 'Sec-Fetch-Dest': dest });
			expect(new URL(headers.location).host).toBe('auth.test');
		}

		await signIn(browser, host);
		await browser.agent.get('/api/members').set('Host', host).expect(200);
		const other = await login();
		await other.get('/api/members').set({ Host: host, Cookie: earlier }).expect(403);
		expect(await userIdOn({ agent: other }, host, earlier)).toBeFalsy();
	});

	it('is not part of signing in', async () => {
		const browser = await openBrowser(models.superadmin);
		await signIn(browser, www);
		const host = hostOf(models.communityA);
		await signIn(browser, host);
		await browser.agent.get('/api/members').set('Host', host).expect(403);
	});
});

describe('signing out', () => {
	const hosts = () => [www, hostOf(models.communityA), customDomain];

	it.each([
		['post', '/auth/logout'],
		['get', '/api/logout'],
	])('ends the sessions on every host with %s %s', async (method, path) => {
		const { member } = models;
		const browser = await openBrowser(member);
		const elsewhere = await openBrowser(member);
		for (const host of hosts()) {
			// biome-ignore lint/performance/noAwaitInLoops: one host at a time
			await signIn(browser, host);
			await signIn(elsewhere, host);
		}
		const res = await browser.agent[method](path).set('Host', hostOf(models.communityA));
		if (method === 'post') {
			expect(res.headers.location).toContain('/auth/signout?redirect_uri=');
		}
		expect(cookiesFrom(res)).toContain('pp-lic=pp-lo; Path=/');
		for (const host of hosts()) {
			// biome-ignore lint/performance/noAwaitInLoops: one host at a time
			expect(await userIdOn(browser, host), host).toBeFalsy();
			expect(await userIdOn(elsewhere, host), host).toBe(member.id);
		}
	});

	it('updates the cache cookie of the other hosts at their next request', async () => {
		const browser = await openBrowser(models.member);
		const signedIn = `pp-lic=${getPPLic(models.member)};`;
		for (const host of hosts()) {
			// biome-ignore lint/performance/noAwaitInLoops: one host at a time
			await signIn(browser, host);
		}
		await browser.agent.post('/auth/logout').set('Host', www);
		const res = await browser.agent.get('/search').set('Host', customDomain);
		expect(cookiesFrom(res).some((c) => c.startsWith('pp-lic=;'))).toBe(true);
		expect(cookiesFrom(res).some((c) => c.startsWith(signedIn))).toBe(false);
		expect(res.headers['cache-control']).toBe('private, no-store');
	});
});

describe('embedding', () => {
	it('is for the pages of a community, not for www and dashboards', async () => {
		const { member, communityA } = models;
		const browser = await openBrowser(member);
		const host = hostOf(communityA);
		await signIn(browser, www);
		await signIn(browser, host);
		const policyOf = async (onHost: string, path: string) =>
			(await browser.agent.get(path).set('Host', onHost).expect(200)).headers[
				'content-security-policy'
			];
		const own = "frame-ancestors 'self'";
		expect(await policyOf(www, '/legal/settings')).toBe(own);
		expect(await policyOf(host, '/dash/overview')).toBe(own);
		expect(await policyOf(host, '/search')).toBeUndefined();
	});
});

describe('a page that needs a login', () => {
	it('asks for it once', async () => {
		const agent = await login();
		const host = hostOf(models.communityA);
		const path = `/api/exports/${crypto.randomUUID()}/download`;
		const first = await agent.get(path).set('Host', host).expect(302);
		const { searchParams } = new URL(first.headers.location, `https://${host}`);
		await agent.get(searchParams.get('redirect')!).set('Host', host).expect(401);
	});
});

describe('other deployments', () => {
	afterEach(() => {
		process.env.APP_URL = `https://${www}`;
		env.PUBPUB_LOCAL_COMMUNITY = undefined;
		setEnvironment(false, false, false);
	});

	it('keep sessions apart on duqduq.org', async () => {
		const { member, communityA, communityB } = models;
		process.env.APP_URL = 'https://www.duqduq.org';
		setEnvironment(false, true, false);
		const duqOf = (community: { subdomain: string }) => `${community.subdomain}.duqduq.org`;
		const browser = await openBrowser(member);
		const { url } = await signIn(browser, duqOf(communityA));
		expect(url.host).toBe(duqOf(communityA));
		expect(await userIdOn(browser, duqOf(communityA))).toBe(member.id);
		expect(await userIdOn(browser, duqOf(communityB))).toBeFalsy();
		expect(await userIdOn(browser, 'www.duqduq.org')).toBeFalsy();

		await signIn(browser, 'www.duqduq.org');
		const { hosts } = await signIn(browser, duqOf(communityB));
		expect(hosts).not.toContain('auth.test');
		const res = await browser.agent
			.get('/search')
			.set({ Host: duqOf(communityB), Cookie: 'connect.sid=old' });
		expect(cookiesFrom(res).join()).toContain('connect.sid=; Domain=.duqduq.org;');
	});

	it.each([
		undefined,
		'PUBPUB_LOCAL_COMMUNITY',
	])('serve the app and a community on localhost (%s)', async (local) => {
		const { member, communityB } = models;
		const host = 'localhost:9876';
		process.env.APP_URL = `http://${host}`;
		env.PUBPUB_LOCAL_COMMUNITY = local && communityB.subdomain;
		const browser = await openBrowser(member);
		const { url } = await signIn(browser, host);
		expect(url.pathname).toBe('/search');
		const send = (method: string, path: string, body?: any) =>
			browser.agent[method](path).set('Host', host).send(body);
		// The default community does not exist here.
		await send('get', '/legal/settings').expect(local ? 200 : 404);
		await send('get', '/api/authTokens').expect(200);
		await send('put', '/api/communities', {
			communityId: communityB.id,
			description: 'From localhost',
		}).expect(200);
		await send('get', '/api/logout').expect(200);
		await send('get', '/api/authTokens').expect(400);
	});
});
