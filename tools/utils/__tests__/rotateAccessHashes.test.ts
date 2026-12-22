import { Collection, Community, Page, Pub } from 'server/models';
import { withAccessHashes } from 'server/utils/accessHashes';
import { modelize, setup, teardown } from 'stubstub';

import { rotateAccessHashes } from '../rotateAccessHashes';

const models = modelize`
	Community community {
		Collection collection {}
		Page page {
			title: "Page"
			slug: "a-page"
		}
		Pub draftPub {}
		Pub releasedPub {
			Release {}
		}
	}
	Community otherCommunity {
		Pub otherPub {}
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
	await Community.update({ viewHash: 'communityview' }, { where: { id: models.community.id } });
	await Pub.update({ commentHash: null }, { where: { id: models.draftPub.id } });
});

teardown(afterAll);

const getHashes = async (model, { id }) => {
	const { viewHash, editHash, commentHash } = await model.findByPk(id, {
		attributes: withAccessHashes(model),
	});
	return { viewHash, editHash, commentHash };
};

describe('rotateAccessHashes', () => {
	it('only counts by default', async () => {
		const { community, draftPub } = models;
		const before = await getHashes(Pub, draftPub);
		const counts = await rotateAccessHashes({ communityId: community.id });
		expect(counts).toMatchObject({ Pubs: 2, Collections: 1, Communities: 1 });
		expect(await getHashes(Pub, draftPub)).toEqual(before);
		expect((await getHashes(Community, community)).viewHash).toEqual('communityview');
	});

	it('includes signups and password resets for the whole site', async () => {
		const counts = await rotateAccessHashes({});
		expect(counts.Users).toBeTypeOf('number');
		expect(counts.Signups).toBeTypeOf('number');
	});

	it('can be limited to unreleased Pubs in one community', async () => {
		const { collection, community, draftPub, otherPub, releasedPub } = models;
		const before = await Promise.all([
			getHashes(Pub, releasedPub),
			getHashes(Pub, otherPub),
			getHashes(Collection, collection),
		]);
		const { viewHash } = await getHashes(Pub, draftPub);
		await rotateAccessHashes({ apply: true, unreleasedOnly: true, communityId: community.id });
		const after = await getHashes(Pub, draftPub);
		expect(after.viewHash).toMatch(/^[a-z0-9]{20}$/);
		expect(after.viewHash).not.toEqual(viewHash);
		expect(after.commentHash).toBeNull();
		expect(
			await Promise.all([
				getHashes(Pub, releasedPub),
				getHashes(Pub, otherPub),
				getHashes(Collection, collection),
			]),
		).toEqual(before);
	});

	it('gives every row its own hashes', async () => {
		const { collection, community, page, releasedPub } = models;
		const pageBefore = await getHashes(Page, page);
		await rotateAccessHashes({ apply: true, communityId: community.id });
		const pub = await getHashes(Pub, releasedPub);
		const { viewHash, editHash } = await getHashes(Collection, collection);
		expect(new Set([pub.viewHash, pub.editHash, viewHash, editHash]).size).toEqual(4);
		expect((await getHashes(Page, page)).viewHash).not.toEqual(pageBefore.viewHash);
		expect((await getHashes(Community, community)).viewHash).toBeNull();
	});
});
