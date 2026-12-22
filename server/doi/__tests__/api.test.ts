import { vi } from 'vitest';

import { Collection, CrossrefDepositRecord, Pub, PubEdge } from 'server/models';
import { login, modelize, setup, teardown } from 'stubstub';

const models = modelize`
	Community community {
		Member {
			permissions: "admin"
			User communityAdmin {}
		}
		Member {
			permissions: "manage"
			User communityManager {}
		}
		Pub pub {
			Release {}
			Member {
				permissions: "admin"
				User pubAdmin {}
			}
		}
		Pub draftOnlyPub {}
		Pub connectedPub {}
		Collection collection {
			title: "Issue me a DOI too"
			kind: "book"
			Member {
				permissions: "admin"
				User collectionAdmin {}
			}
		}
	}
	Community cmsCommunity {
		cmsMode: true
		canonicalBaseUrl: "https://cms.example.org"
		Member {
			permissions: "admin"
			User cmsCommunityAdmin {}
		}
		Pub cmsPub {
			Release {}
		}
	}
	Community otherCommunity {
		Member {
			permissions: "admin"
			User otherAdmin {}
		}
		Pub otherPub {
			doi: "10.21428/other.pub"
			Release {}
		}
		Collection otherCollection {
			title: "Another book"
			kind: "book"
			doi: "10.21428/other.book"
		}
	}
	User guest {}
`;

const { submitDoiData } = vi.hoisted(() => {
	return {
		submitDoiData: vi.fn(),
	};
});

beforeEach(() => {
	vi.mock('server/doi/submit', () => ({
		submitDoiData,
	}));
});

afterEach(() => {
	// doiStub.restore();
	vi.clearAllMocks();
	vi.resetAllMocks();
});

setup(beforeAll, async () => {
	await models.resolve();
});

it('does not let anyone who is not a community admin create a DOI', async () => {
	const { community, guest, pub, collection, pubAdmin, collectionAdmin, communityManager } =
		models;

	const haplessUsers = [guest, pubAdmin, collectionAdmin, communityManager];

	return Promise.all(
		haplessUsers.map(async (user) => {
			const agent = await login(user);
			await agent
				.post('/api/doi')
				.send({ target: 'pub', pubId: pub.id, communityId: community.id })
				.expect(403);
			await agent
				.post('/api/doi')
				.send({
					target: 'collection',
					collectionId: collection.id,
					communityId: community.id,
				})
				.expect(403);
			await agent
				.get('/api/doiPreview')
				.query({ pubId: pub.id, communityId: community.id, target: 'pub' })
				.expect(403);
		}),
	);
});

it('checks permission before looking at connections', async () => {
	const { community, pub, connectedPub, communityAdmin, cmsPub } = models;
	await Pub.update({ doi: '10.1234/connected' }, { where: { id: connectedPub.id } });
	const edge = await PubEdge.create({
		pubId: pub.id,
		targetPubId: connectedPub.id,
		relationType: 'comment',
		pubIsParent: false,
		approvedByTarget: true,
		rank: 'a',
	});
	const fetchMock = vi.fn(async () => new Response('', { status: 404 }));
	vi.stubGlobal('fetch', fetchMock);

	const body = { target: 'pub', pubId: pub.id, communityId: community.id };
	await (await login()).post('/api/doi').send(body).expect(403);
	expect(fetchMock).not.toHaveBeenCalled();

	const { body: refused } = await (await login(communityAdmin))
		.post('/api/doi')
		.send(body)
		.expect(400);
	expect(refused.validationIssues).toHaveLength(1);

	fetchMock.mockClear();
	await (await login(communityAdmin))
		.post('/api/doi')
		.send({ target: 'pub', pubId: [cmsPub.id, pub.id], communityId: community.id })
		.expect(400);
	expect(fetchMock).not.toHaveBeenCalled();

	vi.unstubAllGlobals();
	await edge.destroy();
});

it('forbids issuing a DOI to a Pub without a release', async () => {
	const { communityAdmin, community, draftOnlyPub } = models;
	const agent = await login(communityAdmin);
	await agent
		.post('/api/doi')
		.send({ target: 'pub', pubId: draftOnlyPub.id, communityId: community.id })
		.expect(403);
	await agent
		.get('/api/doiPreview')
		.query({ target: 'pub', pubId: draftOnlyPub.id, communityId: community.id })
		.expect(403);
});

it('lets community admins create a DOI for pubs in their community', async () => {
	const { communityAdmin, community, pub } = models;
	const expectedPubDoi = `10.21428/${community.id.slice(0, 8)}.${pub.id.slice(0, 8)}`;
	const agent = await login(communityAdmin);
	const {
		body: { dois },
	} = await agent
		.post('/api/doi')
		.send({ target: 'pub', pubId: pub.id, communityId: community.id })
		.expect(201);

	await pub.reload();

	const depositRecord = await CrossrefDepositRecord.findOne({
		where: { id: pub.crossrefDepositRecordId },
	});

	expect(dois.pub).toEqual(expectedPubDoi);
	// @ts-expect-error FIXME: Property 'deposit' does not exist on type 'object'.
	expect(depositRecord?.depositJson?.deposit).toEqual(submitDoiData.mock.lastCall?.[0]);
});

it('lets community admins preview a DOI for pubs in their community', async () => {
	const { communityAdmin, community, pub } = models;
	const expectedPubDoi = `10.21428/${community.id.slice(0, 8)}.${pub.id.slice(0, 8)}`;
	const agent = await login(communityAdmin);
	const {
		body: {
			depositJson: { dois: previewDois },
		},
	} = await agent
		.get('/api/doiPreview')
		.query({ target: 'pub', pubId: pub.id, communityId: community.id })
		.expect(200);

	expect(previewDois.pub).toEqual(expectedPubDoi);
});

it('lets community admins create a DOI for collections in their community', async () => {
	const { communityAdmin, community, collection } = models;
	const expectedCollectionDoi = `10.21428/${community.id.slice(0, 8)}.${collection.id.slice(
		0,
		8,
	)}`;
	const agent = await login(communityAdmin);
	const {
		body: { dois },
	} = await agent
		.post('/api/doi')
		.send({ target: 'collection', collectionId: collection.id, communityId: community.id })
		.expect(201);

	await collection.reload();

	const depositRecord = await CrossrefDepositRecord.findOne({
		where: { id: collection.crossrefDepositRecordId },
	});

	expect(dois.collection).toEqual(expectedCollectionDoi);
	// @ts-expect-error FIXME: Property 'deposit' does not exist on type 'object'.
	expect(depositRecord?.depositJson?.deposit).toEqual(submitDoiData.mock.lastCall?.[0]);
});

it('lets community admins preview a DOI for collections in their community', async () => {
	const { communityAdmin, community, collection } = models;
	const expectedCollectionDoi = `10.21428/${community.id.slice(0, 8)}.${collection.id.slice(
		0,
		8,
	)}`;
	const agent = await login(communityAdmin);
	const {
		body: {
			depositJson: { dois: previewDois },
		},
	} = await agent
		.get('/api/doiPreview')
		.query({ target: 'collection', collectionId: collection.id, communityId: community.id })
		.expect(200);

	expect(previewDois.collection).toEqual(expectedCollectionDoi);
});

it('deposits the canonical url for a CMS-mode community', async () => {
	const { cmsCommunityAdmin, cmsCommunity, cmsPub } = models;
	const agent = await login(cmsCommunityAdmin);
	const {
		body: { depositJson },
	} = await agent
		.get('/api/doiPreview')
		.query({ target: 'pub', pubId: cmsPub.id, communityId: cmsCommunity.id })
		.expect(200);

	// Assert on the resource URLs specifically: the deposit head legitimately
	// contains crossref@pubpub.org as the depositor email.
	const { journal } = depositJson.deposit.doi_batch.body;
	expect(journal.journal_metadata.doi_data.resource['#text']).toEqual('https://cms.example.org');
	expect(journal.journal_article.doi_data.resource['#text']).toEqual(
		`https://cms.example.org/pub/${cmsPub.slug}`,
	);
});

it('needs the pub and the collection to be in the community', async () => {
	const { communityAdmin, community, pub, otherCollection } = models;
	const agent = await login(communityAdmin);
	const ids = { communityId: community.id, collectionId: otherCollection.id };
	for (const query of [
		{ ...ids, target: 'collection' },
		{ ...ids, target: 'collection', pubId: pub.id },
	]) {
		// biome-ignore lint/performance/noAwaitInLoops: one request at a time
		await agent.get('/api/doiPreview').query(query).expect(403);
		await agent.get('/api/generateDoi').query(query).expect(403);
		await agent.post('/api/doi').send(query).expect(403);
	}
	expect(submitDoiData).not.toHaveBeenCalled();
});

it("does not deposit a DOI that belongs to another community's work", async () => {
	const { communityAdmin, community, pub, otherPub } = models;
	const agent = await login(communityAdmin);
	const deposit = (body) => agent.post('/api/doi').send({ communityId: community.id, ...body });

	// The first deposit gives the pub a deposit record, so later ones use its stored DOI.
	await deposit({ target: 'pub', pubId: pub.id }).expect(201);
	const { doi: ownDoi } = (await Pub.findByPk(pub.id))!;
	submitDoiData.mockClear();

	await Pub.update({ doi: otherPub.doi.toUpperCase() }, { where: { id: pub.id } });
	await deposit({ target: 'pub', pubId: pub.id }).expect(400);

	const newCollection = await Collection.create({
		title: 'Copied',
		slug: 'copied',
		kind: 'book',
		communityId: community.id,
		doi: '10.21428/other.book',
		metadata: {},
	} as any);
	await deposit({ target: 'collection', collectionId: newCollection.id }).expect(400);
	expect(submitDoiData).not.toHaveBeenCalled();

	await Pub.update({ doi: ownDoi }, { where: { id: pub.id } });
	await deposit({ target: 'pub', pubId: pub.id }).expect(201);
});

it('does not deposit a DOI generated for another community', async () => {
	const { communityAdmin, community, otherCommunity } = models;
	const agent = await login(communityAdmin);
	const idStart = otherCommunity.id.slice(0, 8);
	for (const doi of [`10.21428/${idStart}`, `10.21428/${idStart}.0123abcd`]) {
		// biome-ignore lint/performance/noAwaitInLoops: one deposit at a time
		const { id: collectionId } = await Collection.create({
			title: 'Generated elsewhere',
			slug: `generated-${doi.length}`,
			kind: 'book',
			communityId: community.id,
			doi,
			metadata: {},
		} as any);
		await agent
			.post('/api/doi')
			.send({ target: 'collection', communityId: community.id, collectionId })
			.expect(400);
	}
	expect(submitDoiData).not.toHaveBeenCalled();
});

it('checks the DOI again before the second deposit', async () => {
	const { communityAdmin, community } = models;
	const agent = await login(communityAdmin);
	const collection = await Collection.create({
		title: 'Changing',
		slug: 'changing',
		kind: 'book',
		metadata: {},
		communityId: community.id,
	} as any);
	submitDoiData.mockImplementationOnce(() => collection.update({ doi: '10.21428/other.book' }));
	await agent
		.post('/api/doi')
		.send({ target: 'collection', communityId: community.id, collectionId: collection.id })
		.expect(400);
	expect(submitDoiData).toHaveBeenCalledTimes(1);
});

it('deposits only plain values from collection metadata', async () => {
	const { communityAdmin, community } = models;
	const agent = await login(communityAdmin);
	const collection = await Collection.create({
		title: 'Metadata',
		slug: 'metadata',
		kind: 'book',
		communityId: community.id,
		metadata: { edition: { '#raw': '<doi>10.21428/other.book</doi>' }, isbn: '123' },
	} as any);
	const { body } = await agent
		.get('/api/doiPreview')
		.query({
			target: 'collection',
			communityId: community.id,
			collectionId: collection.id,
		})
		.expect(200);
	expect(body.depositXml).toContain('<isbn>123</isbn>');
	expect(body.depositXml).not.toContain('other.book');
});

it('keeps depositing a DOI that another community has copied', async () => {
	const { communityAdmin, community, pub, otherPub } = models;
	const agent = await login(communityAdmin);
	const body = { target: 'pub', communityId: community.id, pubId: pub.id };
	await agent.post('/api/doi').send(body).expect(201);
	const { doi } = (await Pub.findByPk(pub.id))!;
	await Pub.update({ doi }, { where: { id: otherPub.id } });
	await agent.post('/api/doi').send(body).expect(201);
});

teardown(afterAll);
