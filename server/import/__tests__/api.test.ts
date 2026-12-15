import { z } from 'zod';

import { WorkerTask } from 'server/models';
import { login, modelize, setup, teardown } from 'stubstub';

const models = modelize`
    Community community {
        Member {
            permissions: "manage"
            User communityManager {}
        }
        Pub pub {}
    }
    User otherUser {}
`;

const sourceFilesFor = (assetKey: string) => [
	{
		assetKey,
		clientPath: 'Abstract.md',
		id: 13,
		label: 'document',
		loaded: 1313,
		state: 'complete',
		total: 1313,
	},
];

setup(beforeAll, async () => {
	await models.resolve();
});

teardown(afterAll);

const uuidSchema = z.string().uuid();

// hard to test workers while testing, so this is just a very basic test
describe('/api/import', () => {
	it('succesfully creates an import task and returns task id', async () => {
		const { community, communityManager } = models;

		const agent = await login(communityManager);

		const res = await agent
			.post('/api/import')
			.send({
				sourceFiles: sourceFilesFor(
					`_testing/c${community.id}/u${communityManager.id}/Abstract-01692108643052.md`,
				),
				importerFlags: {},
			})
			.expect(201);

		const id = res.body;

		expect(uuidSchema.safeParse(id)).toEqual({ success: true, data: id });
		const task = await WorkerTask.findByPk(id);
		expect(task?.userId).toEqual(communityManager.id);
	}, 20000);

	it("refuses files from outside the user's own uploads", async () => {
		const { community, communityManager, otherUser } = models;
		const agent = await login(communityManager);
		for (const assetKey of [
			'_testing/Abstract-01692108643052.md',
			`_testing/c${community.id}/u${otherUser.id}/Abstract-01692108643052.md`,
			`_testing/c${community.id}/u${communityManager.id}/../u${otherUser.id}/a.md`,
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			await agent
				.post('/api/import')
				.send({ sourceFiles: sourceFilesFor(assetKey), importerFlags: {} })
				.expect(403);
		}
	});

	it('refuses logged-out users', async () => {
		const agent = await login();
		await agent
			.post('/api/import')
			.send({ sourceFiles: sourceFilesFor('_testing/c1/u1/a.md'), importerFlags: {} })
			.expect(403);
	});
});
