import { setEnv } from 'server/env';
import { WorkerTask } from 'server/models';
import { login, modelize, setup } from 'stubstub';

const models = modelize`
	User user {}
`;

let importTask: WorkerTask;
let exportTask: WorkerTask;

setup(beforeAll, async () => {
	await models.resolve();
	importTask = await WorkerTask.create({ type: 'import', input: {}, output: { done: true } });
	exportTask = await WorkerTask.create({ type: 'export', input: {}, output: { done: true } });
});

describe('GET /api/workerTasks', () => {
	it('hides non-export tasks from logged-out users', async () => {
		const agent = await login();
		await agent.get(`/api/workerTasks?workerTaskId=${importTask.id}`).expect(404);
	});

	it('returns tasks to logged-in users', async () => {
		const agent = await login(models.user);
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
		const agent = await login(models.user);
		await agent.post('/api/import').send({ sourceFiles: [] }).expect(503);
		await agent.post('/api/export').send({}).expect(503);
	});

	it('still reports on a task', async () => {
		setEnv('IMPORT_EXPORT_PAUSED', true);
		const agent = await login(models.user);
		await agent.get(`/api/workerTasks?workerTaskId=${importTask.id}`).expect(201);
	});
});
