import express from 'express';
import session from 'express-session';
import passport from 'passport';
import supertest from 'supertest';

import { SpamTag, User } from 'server/models';
import { login, modelize, setup, teardown } from 'stubstub';

import { newSessionOnLogin, SESSION_COOKIE } from '../sessionGuards';

const customDomain = `journal-${crypto.randomUUID().slice(0, 8)}.example.org`;

const models = modelize`
	User user {}
	User secondUser {}
	Community community {
		Member {
			permissions: "admin"
			User admin {
				AuthToken token {
					expiresAt: null
				}
			}
		}
	}
	Community communityWithDomain {
		domain: ${customDomain}
		Member {
			permissions: "admin"
			user: admin
		}
	}
	User newMember {}
`;

setup(beforeAll, async () => {
	await models.resolve();
});

teardown(afterAll);

const sessionCookieOf = (res: supertest.Response) =>
	([] as string[])
		.concat(res.headers['set-cookie'] ?? [])
		.find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`));

const sidOf = (res: supertest.Response) => sessionCookieOf(res)?.split(';')[0];

describe('sessions at login', () => {
	const credentials = (user: any) => ({ email: user.email, password: user.sha3hashedPassword });

	it('starts a new session when someone else signs in', async () => {
		const { user, secondUser, community } = models;
		const loggedOut = await login();
		const host = `${community.subdomain}.pubpub.org`;
		const first = await loggedOut
			.post('/api/login')
			.set('Host', host)
			.send(credentials(user))
			.expect(201);
		const firstSid = sidOf(first)!;
		const cookie = sessionCookieOf(first);
		expect(cookie).not.toContain('Domain');
		expect(cookie).toContain('SameSite=Lax');

		const fresh = await login();
		const second = await fresh
			.post('/api/login')
			.set('Host', host)
			.set('Cookie', firstSid)
			.send(credentials(secondUser))
			.expect(201);
		expect(sidOf(second)).not.toBe(firstSid);

		const other = await login();
		const listNotifications = (sid: string) =>
			other.get('/api/userNotifications').set('Host', host).set('Cookie', sid);
		await listNotifications(firstSid).expect(404);
		await listNotifications(sidOf(second)!).expect(200);
	});

	it('keeps the session when the same user signs in again', async () => {
		const app = express();
		app.use(session({ secret: 'test', resave: false, saveUninitialized: false }));
		app.use(passport.initialize());
		app.use(passport.session());
		app.use(newSessionOnLogin());
		app.get('/login', async (req, res, next) => {
			const user = await User.findOne({ where: { id: String(req.query.id) } });
			req.logIn(user as any, (err) => (err ? next(err) : res.json(req.sessionID)));
		});
		const agent = supertest.agent(app);
		const signIn = async (id: string) => (await agent.get('/login').query({ id })).body;
		const first = await signIn(models.user.id);
		expect(await signIn(models.user.id)).toBe(first);
		expect(await signIn(models.secondUser.id)).not.toBe(first);
	});
});

describe('requests from other pages', () => {
	const createMember = async (
		headers: Record<string, string>,
		community: { id: string; subdomain: string } = models.community,
	) => {
		const { admin, newMember } = models;
		const agent = await login(admin);
		const res = await agent
			.post('/api/members')
			.set('Host', `${community.subdomain}.pubpub.org`)
			.set(headers)
			.type('form')
			.send({
				communityId: community.id,
				targetUserId: newMember.id,
				'value[permissions]': 'view',
			});
		return res.status;
	};

	it.each([
		{ 'Sec-Fetch-Site': 'same-site', Origin: 'https://assets.pubpub.org' },
		{ 'Sec-Fetch-Site': 'cross-site', Origin: 'https://elsewhere.example' },
		{ 'Sec-Fetch-Site': 'cross-site', Origin: 'null' },
		{ 'Sec-Fetch-Site': 'same-site' },
		{ Origin: 'https://assets.pubpub.org' },
		{ Origin: 'null' },
	])('refuses a change with %j', async (headers) => {
		expect(await createMember(headers as Record<string, string>)).toBe(403);
	});

	it('accepts a change from the same host or from a script', async () => {
		const origin = `https://${models.community.subdomain}.pubpub.org`;
		expect(await createMember({ 'Sec-Fetch-Site': 'same-origin', Origin: origin })).toBe(201);
		for (const headers of [{ Origin: origin }, {}] as Record<string, string>[]) {
			// biome-ignore lint/performance/noAwaitInLoops: the same member
			expect(await createMember(headers)).not.toBe(403);
		}
	});

	it('accepts a custom domain that arrives under another host', async () => {
		expect(
			await createMember(
				{ communityhostname: customDomain, Origin: `https://${customDomain}` },
				models.communityWithDomain,
			),
		).toBe(201);
	});

	it('refuses a login from another page', async () => {
		const agent = await login();
		await agent
			.post('/api/login')
			.set('Origin', 'https://elsewhere.example')
			.send({ email: 'a@example.org', password: 'x' })
			.expect(403);
	});

	it('refuses a sign-up from another page', async () => {
		const agent = await login();
		const res = await agent
			.post('/api/users')
			.set('Origin', 'https://elsewhere.example')
			.send({ email: 'a@example.org' })
			.expect(403);
		expect(res.body.error).toBe('crossOrigin');
	});

	it('refuses a logout from another page', async () => {
		const agent = await login(models.user);
		await agent.get('/api/logout').set('Sec-Fetch-Site', 'same-site').expect(403);
		await agent.get('/api/authTokens').expect(200);
		await agent.get('/api/logout').set('Sec-Fetch-Site', 'same-origin').expect(200);
		await agent.get('/api/authTokens').expect(400);
	});

	it('does not concern API tokens', async () => {
		const { token, community } = models;
		const agent = await login();
		const res = await agent
			.post('/api/members')
			.set('Host', `${community.subdomain}.pubpub.org`)
			.set('Authorization', `Bearer ${token.token}`)
			.set('Origin', 'https://elsewhere.example')
			.send({});
		expect(res.status).toBe(400);
	});
});

describe('API tokens of a restricted user', () => {
	it('stop working', async () => {
		const { token, community, admin } = models;
		const agent = await login();
		const list = () =>
			agent
				.get('/api/members')
				.set('Host', `${community.subdomain}.pubpub.org`)
				.set('Authorization', `Bearer ${token.token}`);
		await list().expect(200);
		const tag = await SpamTag.create({
			status: 'confirmed-spam',
			spamScore: 1,
			spamScoreComputedAt: new Date(),
			fields: {},
		} as any);
		await User.update({ spamTagId: tag.id }, { where: { id: admin.id } });
		await list().expect(403);
	});
});
