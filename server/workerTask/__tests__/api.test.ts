import { setEnv } from 'server/env';
import { WorkerTask } from 'server/models';
import { login, modelize, setup } from 'stubstub';

const models = modelize`
	Community community {
		Member {
			permissions: "admin"
			User communityAdmin {}
		}
	}
	User owner {}
	User stranger {}
`;

let importTask: WorkerTask;
let exportTask: WorkerTask;
let collectionExportTask: WorkerTask;

setup(beforeAll, async () => {
	await models.resolve();
	importTask = await WorkerTask.create({
		type: 'import',
		input: {},
		output: { done: true },
		userId: models.owner.id,
	});
	exportTask = await WorkerTask.create({ type: 'export', input: {}, output: { done: true } });
	collectionExportTask = await WorkerTask.create({
		type: 'collectionExport',
		input: { communityId: models.community.id },
		output: { done: true },
		userId: models.owner.id,
	});
});

describe('GET /api/workerTasks', () => {
	it('hides non-export tasks from logged-out users', async () => {
		const agent = await login();
		await agent.get(`/api/workerTasks?workerTaskId=${importTask.id}`).expect(404);
	});

	it('returns tasks to the user who started them', async () => {
		const agent = await login(models.owner);
		const { body } = await agent
			.get(`/api/workerTasks?workerTaskId=${importTask.id}`)
			.expect(201);
		expect(body).toEqual({
			id: importTask.id,
			isProcessing: null,
			error: null,
			output: { done: true },
		});
	});

	it('hides tasks from other users', async () => {
		const agent = await login(models.stranger);
		await agent.get(`/api/workerTasks?workerTaskId=${importTask.id}`).expect(404);
		await agent.get(`/api/workerTasks?workerTaskId=${collectionExportTask.id}`).expect(404);
	});

	it("returns a community's tasks to its admins", async () => {
		const agent = await login(models.communityAdmin);
		await agent.get(`/api/workerTasks?workerTaskId=${collectionExportTask.id}`).expect(201);
		await agent.get(`/api/workerTasks?workerTaskId=${importTask.id}`).expect(404);
	});

	it('returns export tasks to logged-out users', async () => {
		const agent = await login();
		await agent.get(`/api/workerTasks?workerTaskId=${exportTask.id}`).expect(201);
	});
});

describe('while IMPORT_EXPORT_PAUSED is set', () => {
	afterEach(() => {
		setEnv('IMPORT_EXPORT_PAUSED', false);
	});

	it('refuses to start an import or export', async () => {
		setEnv('IMPORT_EXPORT_PAUSED', true);
		const agent = await login(models.owner);
		await agent.post('/api/import').send({ sourceFiles: [] }).expect(503);
		await agent.post('/api/export').send({}).expect(503);
	});

	it('still reports on a task', async () => {
		setEnv('IMPORT_EXPORT_PAUSED', true);
		const agent = await login(models.owner);
		await agent.get(`/api/workerTasks?workerTaskId=${importTask.id}`).expect(201);
	});
});
