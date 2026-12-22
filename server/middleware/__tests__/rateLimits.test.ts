import type supertest from 'supertest';

import { randomBytes, randomUUID } from 'crypto';
import { vi } from 'vitest';

import { WorkerTask } from 'server/models';
import { login, modelize, setup, teardown } from 'stubstub';

import { conversionRoutes, rateLimits } from '../rateLimits';

vi.mock('server/uploadPolicy/queries', () => ({
	getUploadPolicy: vi.fn(() => ({ bucket: 'assets.pubpub.org' })),
}));

let exportTask: WorkerTask;

setup(beforeAll, async () => {
	exportTask = await WorkerTask.create({ type: 'export', input: {}, output: { done: true } });
});

teardown(afterAll);

beforeEach(() => {
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

const randomIp = () => `2001:db8:${randomBytes(4).toString('hex').match(/.{4}/g)?.join(':')}::1`;

const newUser = async () => {
	const models = modelize`User user {}`;
	await models.resolve();
	return { user: models.user, agent: await login(models.user) };
};

/** Sends `count` requests in batches and returns their statuses */
const send = async (count: number, request: () => supertest.Test) => {
	const statuses: number[] = [];
	for (let sent = 0; sent < count; sent += 50) {
		const batch = Array.from({ length: Math.min(50, count - sent) }, () => request());
		// biome-ignore lint/performance/noAwaitInLoops: batches
		const responses = await Promise.all(batch);
		statuses.push(...responses.map((res) => res.status));
	}
	return statuses;
};

const importBody = {
	sourceFiles: [
		{ id: 1, assetKey: '_testing/c1/unobody/a.md', clientPath: 'a.md', loaded: 1, total: 1 },
	],
	importerFlags: {},
};

describe('conversion routes', () => {
	const { perUser, perIp } = rateLimits.conversion;

	it('limits each user across all conversion routes', async () => {
		const ip = randomIp();
		const { agent } = await newUser();
		const statuses = await send(perUser.maxRequests, () =>
			agent.post('/api/import').set('X-Forwarded-For', ip).send(importBody),
		);
		expect(new Set(statuses)).toEqual(new Set([403]));

		for (const route of conversionRoutes) {
			const path = route.path.replace(':pubId', randomUUID());
			// biome-ignore lint/performance/noAwaitInLoops: one route at a time
			await agent.post(path).set('X-Forwarded-For', randomIp()).send(importBody).expect(429);
		}

		const other = await newUser();
		await other.agent
			.post('/api/import')
			.set('X-Forwarded-For', ip)
			.send(importBody)
			.expect(403);
	}, 60000);

	it('limits each address', async () => {
		const ip = randomIp();
		const loggedOut = await login();
		const statuses = await send(perIp.maxRequests, () =>
			loggedOut.post('/api/import').set('X-Forwarded-For', ip).send(importBody),
		);
		expect(new Set(statuses)).toEqual(new Set([403]));

		await loggedOut.post('/api/import').set('X-Forwarded-For', ip).send(importBody).expect(429);
		const { agent } = await newUser();
		await agent.post('/api/import').set('X-Forwarded-For', ip).send(importBody).expect(429);
		await loggedOut
			.post('/api/import')
			.set('X-Forwarded-For', randomIp())
			.send(importBody)
			.expect(403);
	}, 60000);
});

describe('GET /api/uploadPolicy', () => {
	const { perUser, perIp } = rateLimits.uploadPolicy;
	const policy = (agent: supertest.SuperAgentTest, ip: string, userId = 'x') =>
		agent
			.get('/api/uploadPolicy')
			.set('X-Forwarded-For', ip)
			.query({ contentType: 'image/png', key: `c1/u${userId}/a-1.png` });

	it('allows several 200-file imports, then limits the user', async () => {
		const ip = randomIp();
		const { user, agent } = await newUser();
		const statuses = await send(perUser.maxRequests, () => policy(agent, ip, user.id));
		expect(new Set(statuses)).toEqual(new Set([200]));

		await policy(agent, randomIp(), user.id).expect(429);
		const other = await newUser();
		await policy(other.agent, ip, other.user.id).expect(200);
	}, 120000);

	it('limits each address', async () => {
		const ip = randomIp();
		const loggedOut = await login();
		const statuses = await send(perIp.maxRequests, () => policy(loggedOut, ip));
		expect(new Set(statuses)).toEqual(new Set([403]));

		await policy(loggedOut, ip).expect(429);
		const { user, agent } = await newUser();
		await policy(agent, ip, user.id).expect(429);
		await policy(loggedOut, randomIp()).expect(403);
	}, 120000);
});

describe('GET /api/workerTasks', () => {
	const { perUser, perIp } = rateLimits.workerTask;
	const poll = (agent: supertest.SuperAgentTest, ip: string) =>
		agent.get(`/api/workerTasks?workerTaskId=${exportTask.id}`).set('X-Forwarded-For', ip);

	it('does not limit a minute of polling an import, a download and a collection export', async () => {
		const ip = randomIp();
		const { agent } = await newUser();
		// FileImportDialog every 1 s, Download every 1.5 s, ExportCollectionButton every 3 s
		const statuses = await send(60 + 40 + 20, () => poll(agent, ip));
		expect(new Set(statuses)).toEqual(new Set([201]));
	}, 60000);

	it('limits each user', async () => {
		const ip = randomIp();
		const { agent } = await newUser();
		const statuses = await send(perUser.maxRequests, () => poll(agent, ip));
		expect(new Set(statuses)).toEqual(new Set([201]));

		await poll(agent, randomIp()).expect(429);
		await poll(await login(), ip).expect(201);
	}, 60000);

	it('limits each address', async () => {
		const ip = randomIp();
		const loggedOut = await login();
		const statuses = await send(perIp.maxRequests, () => poll(loggedOut, ip));
		expect(new Set(statuses)).toEqual(new Set([201]));

		await poll(loggedOut, ip).expect(429);
		await poll(loggedOut, randomIp()).expect(201);
	}, 120000);
});

describe('login', () => {
	it('limits refused logins for one email', async () => {
		const agent = await login();
		const { maxRequests } = rateLimits.login.perEmail;
		const statuses = await send(maxRequests + 1, () =>
			agent
				.post('/api/login')
				.set('X-Forwarded-For', randomIp())
				.send({ email: 'nobody@example.org', password: 'x' }),
		);
		expect(statuses.filter((status) => status === 429)).toHaveLength(1);
	});
});

describe('link proposals and subscriptions', () => {
	it('limits each user looking up links', async () => {
		const { agent } = await newUser();
		const propose = () => agent.get('/api/pubEdgeProposal?object=x');
		const statuses = await send(rateLimits.pubEdgeProposal.perUser.maxRequests, propose);
		expect(new Set(statuses)).toEqual(new Set([200]));
		await propose().expect(429);
	}, 60000);

	it('limits each address subscribing', async () => {
		const ip = randomIp();
		const loggedOut = await login();
		const subscribe = (from: string) =>
			loggedOut.post('/api/subscribe').set('CF-Connecting-IP', from).send({ email: 'x' });
		const statuses = await send(rateLimits.subscribe.perIp.maxRequests, () => subscribe(ip));
		expect(new Set(statuses)).toEqual(new Set([400]));
		await subscribe(ip).expect(429);
		await subscribe(randomIp()).expect(400);
	}, 60000);
});
