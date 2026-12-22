import { CollectionPub } from 'server/models';
import { expectCreatedActivityItem, login, modelize, setup, teardown } from 'stubstub';

import { createCollectionPub } from '../queries';

type CreateCollectionPubOptions = Parameters<typeof createCollectionPub>[0];

const models = modelize`
	Community community {
		Member {
			permissions: "admin"
			User admin { }
		}
		Pub pub {
			Member {
				permissions: "admin"
				User pubAdmin {}
			}
		}
		Pub anotherPub {}
		Pub pubToAdd {}
		Collection issue {
			title: "My test issue"
			kind: "issue"
			isPublic: true
			Member {
				permissions: "manage"
				User collectionManager {}
			}
		}
		Collection unrestricted {
			title: "My unrestricted collection"
			kind: "issue"
			isRestricted: false
		}
		Collection book {
			title: "Listen. I am a book."
			kind: "book"
			isPublic: true
		}
		Collection tag {
			title: "Just a tag innit"
			kind: "tag"
		}
		Collection privateWithPubs {
			isPublic: false
			Member {
				permissions: "view"
				User privateMember {}
			}
			CollectionPub {
				rank: "a"
				Pub pubInPrivate {
					Release {}
				}
			}
		}
		Collection hasPubs {
			Member {
				permissions: "view"
				User hasPubsMember {}
			}
			isPublic: true
			CollectionPub {
				rank: "a"
				Pub pub1 {
					Release {}
				}
			}
			CollectionPub someCollectionPub {
				rank: "b"
				Pub pub2 {
					Release {}
					Member {
						permissions: "manage"
						User someMember {}
					}
				}
			}
			CollectionPub {
				rank: "c"
				Pub unreleasedPub {
					Member {
						permissions: "view"
						User unreleasePubMember {}
					}
				}
			}
		}
	}
	Community otherCommunity {
		Member {
			permissions: "admin"
			User anotherAdmin { }
		}
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
});

it('gets a list of pubs in a collection', async () => {
	const { community, hasPubs, pub1, pub2 } = models;
	const agent = await login();
	const { body: pubs } = await agent
		.get('/api/collectionPubs')
		.query({ collectionId: hasPubs.id, communityId: community.id })
		.expect(200);
	expect(pubs.map((pub) => pub.id)).toEqual([pub1.id, pub2.id]);
	expect(pubs.some((pub) => pub.viewHash || pub.editHash)).toBe(false);
});

it('uses the collection to decide which Pubs to list', async () => {
	const { anotherAdmin, otherCommunity, hasPubs, privateWithPubs, privateMember, pub1, pub2 } =
		models;
	const list = async (user, collection) => {
		const { body } = await (await login(user))
			.get('/api/collectionPubs')
			.query({ collectionId: collection.id, communityId: otherCommunity.id })
			.expect(200);
		return body.map((pub) => pub.id);
	};
	expect(await list(anotherAdmin, hasPubs)).toEqual([pub1.id, pub2.id]);
	expect(await list(anotherAdmin, privateWithPubs)).toEqual([]);
	expect(await list(privateMember, privateWithPubs)).toEqual([models.pubInPrivate.id]);
});

it('lists unreleased Pubs for users with relevant membership', async () => {
	const {
		admin,
		community,
		hasPubs,
		hasPubsMember,
		pub1,
		pub2,
		unreleasedPub,
		unreleasePubMember,
	} = models;
	await Promise.all(
		[unreleasePubMember, hasPubsMember, admin].map(async (member) => {
			const agent = await login(member);
			const { body: pubs } = await agent
				.get('/api/collectionPubs')
				.query({ collectionId: hasPubs.id, communityId: community.id })
				.expect(200);
			expect(pubs.map((pub) => pub.id)).toEqual([pub1.id, pub2.id, unreleasedPub.id]);
		}),
	);
});

it('creates a collectionPub and sets its rank', async () => {
	const { admin, community, pub, issue } = models;
	const agent = await login(admin);
	const { body: collectionPub } = await expectCreatedActivityItem(
		agent
			.post('/api/collectionPubs')
			.send({ pubId: pub.id, collectionId: issue.id, communityId: community.id })
			.expect(201),
	).toMatchResultingObject((response) => ({
		kind: 'collection-pub-created',
		collectionId: issue.id,
		pubId: pub.id,
		actorId: admin.id,
		payload: {
			collectionPubId: response.body.id,
		},
	}));
	const queriedCollectionPub = await CollectionPub.findOne({
		where: { id: collectionPub.id },
	});
	expect(queriedCollectionPub?.collectionId).toEqual(issue.id);
	expect(queriedCollectionPub?.rank).toEqual('h');
});

it('does not let administrators of other communities create a collectionPub', async () => {
	const { community, anotherAdmin, issue, pub } = models;
	const agent = await login(anotherAdmin);
	await agent
		.post('/api/collectionPubs')
		.send({ pubId: pub.id, collectionId: issue.id, communityId: community.id })
		.expect(403);
});

it('does not let administrators of other communities use their own communityId on foreign collections', async () => {
	const { otherCommunity, anotherAdmin, issue, pub, someCollectionPub } = models;
	const agent = await login(anotherAdmin);
	await agent
		.post('/api/collectionPubs')
		.send({ pubId: pub.id, collectionId: issue.id, communityId: otherCommunity.id })
		.expect(403);
	await agent
		.put('/api/collectionPubs')
		.send({ id: someCollectionPub.id, communityId: otherCommunity.id, rank: 'z' })
		.expect(403);
	await agent
		.delete('/api/collectionPubs')
		.send({ id: someCollectionPub.id, communityId: otherCommunity.id })
		.expect(403);
	const stillThere = await CollectionPub.findOne({ where: { id: someCollectionPub.id } });
	expect(stillThere?.rank).toEqual('b');
});

it('does not let (mere) Pub-level admins add their Pubs to collections', async () => {
	const { community, pubAdmin, issue, pub } = models;
	const agent = await login(pubAdmin);
	await agent
		.post('/api/collectionPubs')
		.send({ pubId: pub.id, collectionId: issue.id, communityId: community.id })
		.expect(403);
});

it('lets Pub-level admins add their Pubs to unrestricted collections', async () => {
	const { community, pubAdmin, unrestricted, pub } = models;
	const agent = await login(pubAdmin);
	await agent
		.post('/api/collectionPubs')
		.send({ pubId: pub.id, collectionId: unrestricted.id, communityId: community.id })
		.expect(201);
});

it('lets collection managers add Pubs to their collections', async () => {
	const { community, collectionManager, issue, pubToAdd } = models;
	const agent = await login(collectionManager);
	await agent
		.post('/api/collectionPubs')
		.send({ pubId: pubToAdd.id, collectionId: issue.id, communityId: community.id })
		.expect(201);
});

it('handles ranks correctly', async () => {
	const { community, admin, issue, pub, anotherPub } = models;
	await CollectionPub.destroy({ where: { collectionId: issue.id } });
	const agent = await login(admin);
	// Add the pub to the issue
	const { body: firstCollectionPub } = await agent
		.post('/api/collectionPubs')
		.send({ pubId: pub.id, collectionId: issue.id, communityId: community.id })
		.expect(201);
	expect(firstCollectionPub.rank).toEqual('h');
	// Add another pub to the issue
	const { body: secondCollectionPub } = await agent
		.post('/api/collectionPubs')
		.send({ pubId: anotherPub.id, collectionId: issue.id, communityId: community.id })
		.expect(201);
	expect(secondCollectionPub.rank).toEqual('q');
});

it('updates reasonable values on a collectionPub', async () => {
	const { admin, pub, issue, community } = models;
	await CollectionPub.destroy({ where: { pubId: pub.id } });
	const collectionPub = await createCollectionPub({
		pubId: pub.id,
		collectionId: issue.id,
	} as CreateCollectionPubOptions);
	const agent = await login(admin);
	await agent
		.put('/api/collectionPubs')
		.send({
			id: collectionPub.id,
			communityId: community.id,
			rank: 'zzz',
			contextHint: 'boo',
		})
		.expect(200);
	const resultingCollectionPub = await CollectionPub.findOne({
		where: { id: collectionPub.id },
	});
	expect(resultingCollectionPub?.rank).toEqual('zzz');
	expect(resultingCollectionPub?.contextHint).toEqual('boo');
});

it('lets Pub managers update pubRanks', async () => {
	const { someCollectionPub, someMember, community } = models;
	const agent = await login(someMember);
	await agent
		.put('/api/collectionPubs')
		.send({
			id: someCollectionPub.id,
			rank: 'zzz',
			pubRank: 'boo',
			communityId: community.id,
		})
		.expect(200);
	const resultingCollectionPub = await CollectionPub.findOne({
		where: { id: someCollectionPub.id },
	});
	expect(resultingCollectionPub?.rank).toEqual(someCollectionPub.rank);
	expect(resultingCollectionPub?.pubRank).toEqual('boo');
});

it('lets a user with appropriate permissions destroy a collectionPub', async () => {
	const { admin, community, pub, issue } = models;
	await CollectionPub.destroy({ where: { pubId: pub.id } });
	const collectionPub = await createCollectionPub({
		pubId: pub.id,
		collectionId: issue.id,
	} as CreateCollectionPubOptions);
	const agent = await login(admin);
	await expectCreatedActivityItem(
		agent
			.delete('/api/collectionPubs')
			.send({
				id: collectionPub.id,
				communityId: community.id,
			})
			.expect(200),
	).toMatchObject({
		kind: 'collection-pub-removed',
		collectionId: issue.id,
		pubId: pub.id,
		actorId: admin.id,
		payload: { collectionPubId: collectionPub.id },
	});
	const deletedCollectionPub = await CollectionPub.findOne({
		where: { id: collectionPub.id },
	});
	expect(deletedCollectionPub).toEqual(null);
});

it('does not let a user with appropriate permissions destroy a collectionPub', async () => {
	const { pubAdmin, community, pub, issue } = models;
	await CollectionPub.destroy({ where: { pubId: pub.id } });
	const collectionPub = await createCollectionPub({
		pubId: pub.id,
		collectionId: issue.id,
	} as CreateCollectionPubOptions);
	const agent = await login(pubAdmin);
	await agent
		.delete('/api/collectionPubs')
		.send({
			id: collectionPub.id,
			communityId: community.id,
		})
		.expect(403);
});

it('lets a user destroy a collectionPub for their Pub in an unrestricted Collection', async () => {
	const { community, pub, pubAdmin, unrestricted } = models;
	await CollectionPub.destroy({ where: { pubId: pub.id } });
	const collectionPub = await createCollectionPub({
		pubId: pub.id,
		collectionId: unrestricted.id,
	} as CreateCollectionPubOptions);
	const agent = await login(pubAdmin);
	await agent
		.delete('/api/collectionPubs')
		.send({
			id: collectionPub.id,
			communityId: community.id,
		})
		.expect(200);
	const deletedCollectionPub = await CollectionPub.findOne({
		where: { id: collectionPub.id },
	});
	expect(deletedCollectionPub).toEqual(null);
});

describe('what to do if pub is missing', () => {
	it('403s if trying to delete a pub that does not exits', async () => {
		const { admin, community } = models;
		const agent = await login(admin);
		await agent
			.delete('/api/collectionPubs')
			.send({
				id: '51cdd239-2cf4-483d-8c25-2a1b90a153df',
				communityId: community.id,
			})
			.expect(403);
	});

	it('403s if trying to update a pub that does not exits', async () => {
		const { admin, community } = models;
		const agent = await login(admin);
		await agent
			.put('/api/collectionPubs')
			.send({
				id: '51cdd239-2cf4-483d-8c25-2a1b90a153df',
				communityId: community.id,
			})
			.expect(403);
	});
});

teardown(afterAll);
