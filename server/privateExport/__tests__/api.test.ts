import { vi } from 'vitest';

import { setEnv } from 'server/env';
import { WorkerTask } from 'server/models';
import { getPrivateExportsClient } from 'server/utils/s3';
import { login, modelize, setup } from 'stubstub';

import { exportDownloadPath } from '../storage';

const { addWorkerTask } = vi.hoisted(() => ({ addWorkerTask: vi.fn() }));
vi.mock('server/utils/workers', () => ({ addWorkerTask }));

const models = modelize`
	Community community {
		Member {
			permissions: "admin"
			User communityAdmin {}
		}
	}
	User owner {}
	User exporter {}
	User stranger {}
`;

const signedUrl = 'https://pubpub-test-private-exports.s3.amazonaws.com/signed';
const DAY_MS = 24 * 60 * 60 * 1000;

let accountTask: WorkerTask;
let communityTask: WorkerTask;
let expiredTask: WorkerTask;
let publicTask: WorkerTask;

const createExportTask = async (
	values: { type: string; input: object; createdAt?: Date },
	output?: string,
) => {
	const task = await WorkerTask.create(values);
	await task.update({ output: (output ?? exportDownloadPath(task.id)) as any });
	return task;
};

setup(beforeAll, async () => {
	await models.resolve();
	accountTask = await createExportTask({
		type: 'accountExport',
		input: { userId: models.owner.id, key: 'account/aaa' },
	});
	communityTask = await createExportTask({
		type: 'communityExport',
		input: { communityId: models.community.id, key: 'community/bbb' },
	});
	expiredTask = await createExportTask({
		type: 'accountExport',
		input: { userId: models.owner.id, key: 'account/ccc' },
		createdAt: new Date(Date.now() - 8 * DAY_MS),
	});
	publicTask = await createExportTask(
		{ type: 'accountExport', input: { userId: models.owner.id, key: 'exports/account/x' } },
		'https://assets.pubpub.org/exports/account/x.zip',
	);
});

let presign: ReturnType<typeof vi.fn>;

beforeEach(() => {
	setEnv('PRIVATE_EXPORTS_BUCKET', 'pubpub-test-private-exports');
	presign = vi.spyOn(getPrivateExportsClient()!, 'getPresignedUrl').mockResolvedValue(signedUrl);
	addWorkerTask.mockResolvedValue({ id: '0a1b2c3d-0000-4000-8000-000000000000' });
});

afterEach(() => {
	setEnv('PRIVATE_EXPORTS_BUCKET', undefined);
	vi.restoreAllMocks();
});

const download = (task: WorkerTask) => exportDownloadPath(task.id);

describe('GET /api/exports/:workerTaskId/download', () => {
	it('sends the account owner to a 15-minute presigned URL', async () => {
		const agent = await login(models.owner);
		const res = await agent.get(download(accountTask)).expect(302);
		expect(res.headers.location).toEqual(signedUrl);
		expect(res.headers['cache-control']).toEqual('no-store');
		expect(presign).toHaveBeenCalledWith('account/aaa.zip', 900);
	});

	it("refuses other users an account's export", async () => {
		for (const user of [models.stranger, models.communityAdmin]) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential logins
			const agent = await login(user);
			await agent.get(download(accountTask)).expect(404);
		}
		expect(presign).not.toHaveBeenCalled();
	});

	it('sends logged-out users to log in', async () => {
		const agent = await login();
		const res = await agent.get(download(accountTask)).expect(302);
		expect(res.headers.location).toEqual(
			`/login?redirect=${encodeURIComponent(`${download(accountTask)}?login=1`)}`,
		);
		await agent.get(`${download(accountTask)}?login=1`).expect(401);
		expect(presign).not.toHaveBeenCalled();
	});

	it("gives a community's export to its admins only", async () => {
		const admin = await login(models.communityAdmin);
		const res = await admin.get(download(communityTask)).expect(302);
		expect(res.headers.location).toEqual(signedUrl);
		expect(presign).toHaveBeenCalledWith('community/bbb.zip', 900);
		presign.mockClear();

		for (const user of [models.owner, models.stranger]) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential logins
			const agent = await login(user);
			await agent.get(download(communityTask)).expect(404);
		}
		expect(presign).not.toHaveBeenCalled();
	});

	it('refuses expired exports, old public ones, and unknown ids', async () => {
		const agent = await login(models.owner);
		await agent.get(download(expiredTask)).expect(404);
		await agent.get(download(publicTask)).expect(404);
		await agent.get('/api/exports/not-a-uuid/download').expect(404);
		expect(presign).not.toHaveBeenCalled();
	});

	it('is off when PRIVATE_EXPORTS_BUCKET is unset', async () => {
		setEnv('PRIVATE_EXPORTS_BUCKET', undefined);
		const agent = await login(models.owner);
		await agent.get(download(accountTask)).expect(404);
	});
});

describe('starting exports', () => {
	const keyOfQueuedTask = () => addWorkerTask.mock.calls[0][0].input.key as string;

	it('gives account exports a random key', async () => {
		const agent = await login(models.exporter);
		await agent.post('/api/account/export').send({}).expect(200);
		expect(keyOfQueuedTask()).toMatch(/^account\/[0-9a-f]{64}$/);
	});

	it('gives community exports a random key', async () => {
		const agent = await login(models.communityAdmin);
		await agent
			.post('/api/communities/export')
			.set('Host', `${models.community.subdomain}.pubpub.org`)
			.send({})
			.expect(200);
		expect(keyOfQueuedTask()).toMatch(/^community\/[0-9a-f]{64}$/);
	});

	it('keeps the old keys when PRIVATE_EXPORTS_BUCKET is unset', async () => {
		setEnv('PRIVATE_EXPORTS_BUCKET', undefined);
		const agent = await login(models.exporter);
		await agent.post('/api/account/export').send({}).expect(200);
		expect(keyOfQueuedTask()).toMatch(
			new RegExp(`^exports/account/${models.exporter.id}/\\d+$`),
		);
	});
});
