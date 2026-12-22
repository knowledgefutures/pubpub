import { Community } from 'server/models';
import { finishDeferredTasks } from 'server/utils/deferred';
import { login, modelize, setup, teardown } from 'stubstub';

import { createPubActivityItem } from '../queries';

const models = modelize`
	Community community {
		Member {
			permissions: "admin"
			User admin {}
		}
		Member {
			permissions: "view"
			User viewer {}
		}
		Collection collection {}
		Pub pub {}
	}
	User visitor {}
`;

setup(beforeAll, async () => {
	await models.resolve();
	const { community } = models;
	await Community.update(
		{ viewHash: 'communityview', editHash: 'communityedit' },
		{ where: { id: community.id } },
	);
});

teardown(afterAll, async () => {
	await finishDeferredTasks();
});

const fetchItems = async (user, scope, status = 200) => {
	const agent = await login(user);
	const { body } = await agent
		.post('/api/activityItems')
		.send({ scope, offset: 0, limit: 50, filters: [] })
		.expect(status);
	return body;
};

describe('/api/activityItems', () => {
	it('uses the rights of the logged-in user', async () => {
		const { admin, community, visitor } = models;
		const scope = { communityId: community.id, loginId: admin.id };
		await fetchItems(undefined, scope, 403);
		await fetchItems(visitor, scope, 403);
	});

	it('returns items without access hashes', async () => {
		const { admin, community, pub, viewer } = models;
		await createPubActivityItem('pub-created', admin.id, pub.id);
		const body = await fetchItems(viewer, { communityId: community.id });
		expect(body.activityItems.length).toBeGreaterThan(0);
		expect(body.associations.pub[pub.id].title).toEqual(pub.title);
		const text = JSON.stringify(body);
		for (const hash of [pub.viewHash, pub.editHash, 'communityview', 'communityedit']) {
			expect(hash).toBeTruthy();
			expect(text).not.toContain(hash);
		}
	});

	it('only accepts ids in the scope, and uses the most specific one', async () => {
		const { collection, community, pub, viewer } = models;
		await fetchItems(viewer, { communityId: { ne: community.id } }, 400);
		const { associations } = await fetchItems(viewer, {
			communityId: community.id,
			collectionId: collection.id,
			pubId: pub.id,
		});
		expect(Object.keys(associations.collection)).toEqual([]);
	});
});
