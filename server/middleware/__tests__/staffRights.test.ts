import * as crypto from 'node:crypto';
import { vi } from 'vitest';

import { env } from 'server/env';
import { Community, SpamTag, User } from 'server/models';
import { finishDeferredTasks } from 'server/utils/deferred';
import { login, modelize, setup, teardown } from 'stubstub';
import { setEnvironment } from 'utils/environment';

import { dropStaffRights } from '../staffRights';

const HOUR = 60 * 60 * 1000;
const www = 'www.pubpub.org';
const customDomain = `journal-${crypto.randomUUID().slice(0, 8)}.example.org`;

const models = modelize`
	User superadmin {
		isSuperAdmin: true
	}
	User formerSuperadmin {
		isSuperAdmin: true
	}
	User user {}
	User target {}
	Community community {
		Member {
			permissions: "admin"
			User admin {}
		}
		Member {
			permissions: "admin"
			User {
				isSuperAdmin: true
				AuthToken staffToken {
					expiresAt: null
				}
			}
		}
	}
	Community memberCommunity {
		Member {
			permissions: "view"
			user: superadmin
		}
	}
	Community otherCommunity {}
	Community communityWithDomain {
		domain: ${customDomain}
	}
	Community gatedCommunity {
		cmsMode: true
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
	const spamTag = await SpamTag.create({
		status: 'unreviewed',
		spamScore: 1,
		spamScoreComputedAt: new Date(),
		fields: {},
	} as any);
	await Community.update({ spamTagId: spamTag.id }, { where: { id: models.gatedCommunity.id } });
});

teardown(afterAll, () => {
	vi.restoreAllMocks();
});

const hostOf = (community: { subdomain: string }) => `${community.subdomain}.pubpub.org`;

const follow = async (agent, url: string) => {
	const { host, pathname, search } = new URL(url);
	return agent.get(`${pathname}${search}`).set('Host', host);
};

/** Starts a visit from www and follows its redirects to the community. */
const visit = async (user, community, input = community.subdomain) => {
	const agent = await login(user);
	const { body } = await agent
		.post('/auth/staff-visit')
		.set('Host', www)
		.send({ community: input })
		.expect(200);
	expect(new URL(body.url).host).toBe(hostOf(community));
	const toWww = await follow(agent, body.url);
	expect(new URL(toWww.headers.location).host).toBe(www);
	const toCommunity = await follow(agent, toWww.headers.location);
	const sessionSetUrl: string = toCommunity.headers.location;
	expect(new URL(sessionSetUrl).host).toBe(hostOf(community));
	const done = await follow(agent, sessionSetUrl);
	expect(done.status).toBe(302);
	expect(done.headers.location).toBe('/');
	return { agent, sessionSetUrl };
};

const endVisit = (agent, community) =>
	agent.post('/auth/staff-visit/end').set('Host', hostOf(community)).send({}).expect(200);

const setCmsMode = async (agent, community, host = hostOf(community)) => {
	const res = await agent
		.put('/api/communities')
		.set('Host', host)
		.send({ communityId: community.id, canonicalBaseUrl: 'https://journal.example.org' });
	const row = await Community.findByPk(community.id);
	await row!.update({ canonicalBaseUrl: null });
	return { status: res.status, isSet: res.body?.canonicalBaseUrl !== undefined };
};

const loginDataOn = async (agent, host: string) => {
	const { text } = await agent.get('/search').set('Host', host).expect(200);
	const json = text.match(/id="initial-data"[^>]*data-json="([^"]*)"/)![1];
	return JSON.parse(
		json
			.replace(/&quot;/g, '"')
			.replace(/&#x27;/g, "'")
			.replace(/&amp;/g, '&'),
	).loginData;
};

describe('dropping staff rights', () => {
	it('is never saved', async () => {
		const { superadmin } = models;
		const user = (await User.findByPk(superadmin.id))!;
		dropStaffRights(user as any);
		expect(user.isSuperAdmin).toBe(false);
		expect(user.toJSON().isSuperAdmin).toBe(false);
		await user.save();
		await user.update({ bio: 'changed' });
		const row = (await User.findByPk(superadmin.id))!;
		expect(row.bio).toBe('changed');
		expect(row.isSuperAdmin).toBe(true);
	});
});

describe('a superadmin on a community host', () => {
	it('keeps staff rights on www', async () => {
		const agent = await login(models.superadmin);
		await agent.get('/superadmin/spam').set('Host', www).expect(200);
		await agent.get('/api/superadmin/doi-redeposit').set('Host', www).expect(400);
		await agent.get('/api/communityBans').set('Host', www).expect(200);
		expect((await setCmsMode(agent, models.community, www)).isSet).toBe(true);
	});

	it('is an ordinary user', async () => {
		const { superadmin, community, target, otherCommunity } = models;
		const agent = await login(superadmin);
		const host = hostOf(community);
		const requests: [method: string, path: string, body?: any][] = [
			['put', '/api/spamTags', { communityId: community.id, status: 'confirmed-spam' }],
			['put', '/api/spamTags/user', { userId: target.id, status: 'confirmed-spam' }],
			['delete', '/api/spamTags/user', { userId: target.id }],
			['post', '/api/spamTags/queryUsersForSpam', {}],
			['post', '/api/spamTags/queryCommunitiesForSpam', {}],
			['post', '/api/spamTags/userRecentDiscussions', { userId: target.id }],
			['get', '/api/communityBans'],
			['get', `/api/communityBans?communityId=${community.id}`],
			['get', '/api/orgs'],
			['get', '/api/communityTemplates'],
			['get', '/api/platformAnalytics'],
			['put', '/api/exploreFeatured', { communityId: community.id, isFeatured: true }],
			['post', '/api/landingPageFeatures', { proposal: 'x', proposalKind: 'community' }],
			['delete', '/api/authTokens', { token: 'x' }],
			['get', `/api/authTokens/community/${community.id}`],
			['get', '/api/members'],
			['put', '/api/communities', { communityId: otherCommunity.id, title: 'x' }],
		];
		for (const [method, path, body] of requests) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			const { status } = await agent[method](path).set('Host', host).send(body);
			expect([403, 404], `${method} ${path} gave ${status}`).toContain(status);
		}
		await agent
			.put('/api/users')
			.set('Host', host)
			.send({ userId: target.id, bio: 'changed' })
			.then(() => {});
		expect((await User.findByPk(target.id))!.bio).not.toBe('changed');
	});

	it('is still known as staff, for links to www', async () => {
		const { superadmin, user, community } = models;
		const agent = await login(superadmin);
		expect(await loginDataOn(agent, hostOf(community))).toMatchObject({
			isSuperAdmin: false,
			isStaff: true,
			isStaffVisit: false,
		});
		expect(await loginDataOn(await login(user), hostOf(community))).toMatchObject({
			isSuperAdmin: false,
			isStaff: false,
		});
	});

	it('keeps their memberships, and their account', async () => {
		const { superadmin, memberCommunity, gatedCommunity } = models;
		const agent = await login(superadmin);
		const host = hostOf(memberCommunity);
		await agent.get('/dash/overview').set('Host', host).expect(200);
		await agent.get('/search').set('Host', hostOf(gatedCommunity)).expect(404);
		const changeName = (onHost: string) =>
			agent
				.put('/api/users')
				.set('Host', onHost)
				.send({ userId: superadmin.id, firstName: 'New', lastName: 'Name' });
		await changeName(host).expect(403);
		await changeName(www).expect(201);
		expect((await User.findByPk(superadmin.id))!.isSuperAdmin).toBe(true);
	});

	it('is an ordinary user on a custom domain too', async () => {
		const { superadmin, communityWithDomain } = models;
		const agent = await login(superadmin);
		expect((await setCmsMode(agent, communityWithDomain, customDomain)).status).toBe(403);
		await agent.get('/api/orgs').set('Host', customDomain).expect(403);
		const { headers } = await agent.get('/superadmin/spam').set('Host', customDomain);
		expect(headers.location).toBe(`https://${www}/superadmin/spam`);
	});

	it('is sent to www for the superadmin dashboard', async () => {
		const { superadmin, community } = models;
		const agent = await login(superadmin);
		const host = hostOf(community);
		for (const path of ['/superadmin', '/superadmin/spam?q=x', '/SuperAdmin/spam']) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			const res = await agent.get(path).set('Host', host).expect(302);
			expect(res.headers.location).toBe(`https://${www}${path}`);
			expect(res.headers['cache-control']).toBe('private, no-store');
		}
		await agent.get('/api/superadmin/suggested-orgs-summaries').set('Host', host).expect(404);
		await agent.get('/API/superadmin/doi-redeposit').set('Host', host).expect(404);
		await agent
			.post('/api/superadmin/custom-domains')
			.set('Host', host)
			.send({ communityId: community.id, domain: 'journal.example.org' })
			.expect(404);
	});

	it('cannot be banned or marked as spam', async () => {
		const { admin, superadmin, formerSuperadmin, community } = models;
		await (await login(admin))
			.post('/api/communityBans')
			.set('Host', hostOf(community))
			.send({ userId: superadmin.id, communityId: community.id, reason: 'spam-content' })
			.expect(403, { error: 'Cannot ban a platform administrator' });
		await (await login(superadmin))
			.put('/api/spamTags/user')
			.set('Host', www)
			.send({ userId: formerSuperadmin.id, status: 'confirmed-spam' })
			.expect(403, { error: 'Cannot mark a platform administrator as spam' });
	});
});

describe("a superadmin's API token", () => {
	it('works in its community, without staff rights', async () => {
		const { staffToken, community } = models;
		const agent = await login();
		const request = (method: string, path: string) =>
			agent[method](path)
				.set('Host', hostOf(community))
				.set('Authorization', `Bearer ${staffToken.token}`);
		await request('get', '/api/members').expect(200);
		await request('get', `/api/authTokens/community/${community.id}`).expect(200);
		await request('get', '/api/orgs').expect(403);
		await request('get', '/api/platformAnalytics').expect(404);
		await request('delete', '/api/authTokens').send({ token: 'x' }).expect(403);
	});
});

describe('a staff visit', () => {
	it('starts on www only, for superadmins only', async () => {
		const { superadmin, user, community } = models;
		const start = async (person, host: string, headers = {}) =>
			(await login(person))
				.post('/auth/staff-visit')
				.set({ Host: host, ...headers })
				.send({ community: community.subdomain });
		expect((await start(superadmin, hostOf(community))).status).toBe(404);
		expect((await start(user, www)).status).toBe(404);
		expect((await start(undefined, www)).status).toBe(404);
		const elsewhere = { 'Sec-Fetch-Site': 'same-site', Origin: `https://${hostOf(community)}` };
		expect((await start(superadmin, www, elsewhere)).status).toBe(403);
		await (await login(superadmin))
			.post('/auth/staff-visit')
			.set('Host', www)
			.send({ community: 'no-such-community' })
			.expect(404, { error: 'Community not found' });
	});

	it('gives superadmin rights in that community only', async () => {
		const { superadmin, community, otherCommunity, target } = models;
		const log = vi.spyOn(console, 'log');
		const { agent } = await visit(superadmin, community);
		expect(log).toHaveBeenCalledWith(
			JSON.stringify({
				event: 'staff-visit',
				userId: superadmin.id,
				communityId: community.id,
			}),
		);
		const host = hostOf(community);

		expect(await setCmsMode(agent, community)).toEqual({ status: 200, isSet: true });
		const { text } = await agent.get('/dash/settings').set('Host', host).expect(200);
		expect(text).toContain('End visit');
		await agent.get('/api/members').set('Host', host).expect(200);
		await agent.get(`/api/authTokens/community/${community.id}`).set('Host', host).expect(200);
		expect(await loginDataOn(agent, host)).toMatchObject({
			isSuperAdmin: false,
			isStaff: true,
			isStaffVisit: true,
		});

		expect((await setCmsMode(agent, otherCommunity, host)).status).toBe(403);
		await agent
			.get(`/api/authTokens/community/${otherCommunity.id}`)
			.set('Host', host)
			.expect(403);
		await agent
			.put('/api/spamTags/user')
			.set('Host', host)
			.send({ userId: target.id, status: 'confirmed-spam' })
			.expect(403);
		await agent.get('/api/orgs').set('Host', host).expect(403);
		await agent.get('/api/communityBans').set('Host', host).expect(403);
		await agent.get('/api/communityTemplates').set('Host', host).expect(403);
		await agent.get('/api/superadmin/doi-redeposit').set('Host', host).expect(404);
		await agent
			.post('/api/authTokens')
			.set('Host', host)
			.send({ expiresAt: 'never', communityId: community.id })
			.expect(403);

		const otherHost = hostOf(otherCommunity);
		expect((await setCmsMode(agent, otherCommunity)).status).toBe(403);
		expect((await setCmsMode(agent, community, otherHost)).status).toBe(403);
		expect((await loginDataOn(agent, otherHost)).isStaffVisit).toBe(false);
		await agent.get('/superadmin/spam').set('Host', www).expect(200);
		expect((await loginDataOn(agent, www)).isStaffVisit).toBe(false);

		expect(await setCmsMode(agent, community)).toEqual({ status: 200, isSet: true });
		await endVisit(agent, community);
		expect((await setCmsMode(agent, community)).status).toBe(403);
	});

	it('opens a community that is hidden from the public', async () => {
		const { superadmin, gatedCommunity } = models;
		const { agent } = await visit(
			superadmin,
			gatedCommunity,
			`https://${hostOf(gatedCommunity)}/dash`,
		);
		await agent.get('/search').set('Host', hostOf(gatedCommunity)).expect(200);
		await endVisit(agent, gatedCommunity);
		await agent.get('/search').set('Host', hostOf(gatedCommunity)).expect(404);
	});

	it('keeps the links of a community with a custom domain on its own host', async () => {
		const { superadmin, communityWithDomain } = models;
		const { agent } = await visit(superadmin, communityWithDomain);
		const host = hostOf(communityWithDomain);
		const { text } = await agent.get('/dash/settings').set('Host', host).expect(200);
		expect(text).not.toContain(`https://${customDomain}`);
		await endVisit(agent, communityWithDomain);
	});

	it("purges the community's own domain when it changes something", async () => {
		const { superadmin, communityWithDomain, community } = models;
		const fetchMock = vi
			.spyOn(global, 'fetch')
			.mockImplementation(async () => Response.json({ status: 'ok' }));
		const isPurgeOn = env.TEST_FASTLY_PURGE;
		env.TEST_FASTLY_PURGE = true;
		const getPurgedTags = async (target) => {
			const { agent } = await visit(superadmin, target);
			await finishDeferredTasks();
			fetchMock.mockClear();
			expect((await setCmsMode(agent, target)).status).toBe(200);
			await finishDeferredTasks();
			const tags = fetchMock.mock.calls
				.map(([url]) => String(url))
				.filter((url) => url.includes('/purge/'))
				.map((url) => url.split('/purge/')[1]);
			await endVisit(agent, target);
			return tags.sort();
		};
		try {
			expect(await getPurgedTags(communityWithDomain)).toEqual(
				[customDomain, hostOf(communityWithDomain)].sort(),
			);
			expect(await getPurgedTags(community)).toEqual([hostOf(community)]);
		} finally {
			env.TEST_FASTLY_PURGE = isPurgeOn;
			fetchMock.mockRestore();
		}
	});

	it('ends after an hour', async () => {
		const { superadmin, community } = models;
		const { agent } = await visit(superadmin, community);
		const now = Date.now();
		const clock = vi.spyOn(Date, 'now');
		try {
			clock.mockReturnValue(now + HOUR - 60_000);
			expect((await setCmsMode(agent, community)).status).toBe(200);
			clock.mockReturnValue(now + HOUR + 1000);
			expect((await setCmsMode(agent, community)).status).toBe(403);
			expect((await loginDataOn(agent, hostOf(community))).isStaffVisit).toBe(false);
		} finally {
			clock.mockRestore();
		}
	});

	it('ends when the person stops being a superadmin', async () => {
		const { formerSuperadmin, community } = models;
		const { agent } = await visit(formerSuperadmin, community);
		expect((await setCmsMode(agent, community)).status).toBe(200);
		await User.update({ isSuperAdmin: false }, { where: { id: formerSuperadmin.id } });
		expect((await setCmsMode(agent, community)).status).toBe(403);
		await User.update({ isSuperAdmin: true }, { where: { id: formerSuperadmin.id } });
		expect((await setCmsMode(agent, community)).status).toBe(403);
	});

	it('has a link that works once, in the browser that asked for it', async () => {
		const { superadmin, community } = models;
		const { agent, sessionSetUrl } = await visit(superadmin, community);
		expect((await follow(agent, sessionSetUrl)).status).toBe(400);
		await endVisit(agent, community);

		const { body } = await agent
			.post('/auth/staff-visit')
			.set('Host', www)
			.send({ community: community.subdomain });
		const toWww = await follow(agent, body.url);
		const { headers } = await follow(agent, toWww.headers.location);
		const elsewhere = await follow(await login(), headers.location);
		expect(elsewhere.headers.location).toMatch(/^\/auth\/login\?/);
	});
});

describe('other deployments', () => {
	afterEach(() => {
		process.env.APP_URL = `https://${www}`;
		env.PUBPUB_LOCAL_COMMUNITY = undefined;
		setEnvironment(false, false, false);
	});

	it('keep staff rights on www.duqduq.org', async () => {
		const { superadmin, community } = models;
		const agent = await login(superadmin);
		process.env.APP_URL = 'https://www.duqduq.org';
		setEnvironment(false, true, false);
		const host = `${community.subdomain}.duqduq.org`;
		await agent.get('/api/communityBans').set('Host', 'www.duqduq.org').expect(200);
		await agent.get('/api/communityBans').set('Host', host).expect(403);
		const { body } = await agent
			.post('/auth/staff-visit')
			.set('Host', 'www.duqduq.org')
			.send({ community: host })
			.expect(200);
		expect(body.url).toBe(`https://${host}/auth/login`);
	});

	it('use localhost for staff rights and visits', async () => {
		const { superadmin, user, community } = models;
		const host = 'localhost:9876';
		process.env.APP_URL = `http://${host}`;
		const agent = await login(superadmin);
		await agent.get('/api/communityBans').set('Host', host).expect(200);
		await (await login(user)).get('/api/communityBans').set('Host', host).expect(403);
		await agent
			.post('/auth/staff-visit')
			.set('Host', host)
			.send({ community: community.subdomain })
			.expect(200, { url: '/' });
		expect(await loginDataOn(agent, host)).toMatchObject({
			isSuperAdmin: true,
			isStaffVisit: true,
		});
		await agent.post('/auth/staff-visit/end').set('Host', host).send({}).expect(200);
		expect((await loginDataOn(agent, host)).isStaffVisit).toBe(false);
	});
});
