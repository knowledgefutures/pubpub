import { ExternalPublication, PubEdge, Release } from 'server/models';
import { createPubEdge } from 'server/pubEdge/queries';
import { expectCreatedActivityItem, login, modelize, setup, teardown } from 'stubstub';

const models = modelize`
	User superAdmin {
		isSuperAdmin: true
	}
	Community {
		Member {
			permissions: "manage"
			User communityManager {}
		}
		Pub sourcePub {
			Member {
				permissions: "manage"
				User sourcePubManager {}
			}
			Member {
				permissions: "edit"
				User sourcePubEditor {}
			}
		}
		Pub anotherPub {
			Member {
				permissions: "manage"
				User anotherPubManager {}
			}
		}
	}
	Community anotherCommunity {
		Pub targetPub {
			Release {}
			Member {
				permissions: "manage"
				User targetPubManager {}
			}
		}
		Pub unreleasedPub {}
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
});
teardown(afterAll);

it('does not create a PubEdge for a user with edit permissions', async () => {
	const { sourcePubEditor, sourcePub, targetPub } = models;
	const agent = await login(sourcePubEditor);
	await agent
		.post('/api/pubEdges')
		.send({
			pubId: sourcePub.id,
			relationType: 'review',
			pubIsParent: true,
			targetPubId: targetPub.id,
		})
		.expect(403);
});

it('does not let a manager create a PubEdge targeting their Pub', async () => {
	const { targetPubManager, sourcePub, targetPub } = models;
	const agent = await login(targetPubManager);
	await agent
		.post('/api/pubEdges')
		.send({
			pubId: sourcePub.id,
			relationType: 'review',
			pubIsParent: true,
			targetPubId: targetPub.id,
		})
		.expect(403);
});

it('lets a manager create a PubEdge to another Pub', async () => {
	const { sourcePubManager, sourcePub, targetPub } = models;
	const agent = await login(sourcePubManager);
	const { body: resultingEdge } = await expectCreatedActivityItem(
		agent
			.post('/api/pubEdges')
			.send({
				pubId: sourcePub.id,
				relationType: 'review',
				pubIsParent: true,
				targetPubId: targetPub.id,
			})
			.expect(201),
	).toMatchResultingObject((response) => ({
		kind: 'pub-edge-created',
		actorId: sourcePubManager.id,
		pubId: sourcePub.id,
		payload: { pubEdgeId: response.body.id, target: { pub: { id: targetPub.id } } },
	}));
	expect(resultingEdge.pubId).toEqual(sourcePub.id);
	expect(resultingEdge.targetPubId).toEqual(targetPub.id);
	expect(resultingEdge.pubIsParent).toEqual(true);
	expect(resultingEdge.approvedByTarget).toEqual(false);
	expect(resultingEdge.targetPub.editHash).toBeUndefined();
	const { body: fetchedEdge } = await agent.get(`/api/pubEdges/${resultingEdge.id}`).expect(200);
	expect(fetchedEdge.targetPub.id).toEqual(targetPub.id);
	expect(fetchedEdge.targetPub.editHash).toBeUndefined();
	expect(fetchedEdge.targetPub.viewHash).toBeUndefined();
});

it('only connects to and shows unreleased Pubs to people who can view them', async () => {
	const { sourcePubManager, superAdmin, sourcePub, unreleasedPub, targetPub } = models;
	const agent = await login(sourcePubManager);
	const edge = { pubId: sourcePub.id, relationType: 'review' as const, pubIsParent: true };
	await agent
		.post('/api/pubEdges')
		.send({ ...edge, targetPubId: unreleasedPub.id })
		.expect(403);
	const existing = await PubEdge.create({
		...edge,
		targetPubId: targetPub.id,
		rank: 'z',
		approvedByTarget: false,
	});
	await agent
		.put('/api/pubEdges')
		.send({ pubEdgeId: existing.id, targetPubId: unreleasedPub.id })
		.expect(403);
	await existing.update({ targetPubId: unreleasedPub.id });
	const getTargetPub = async (user?, host = 'demo.pubpub.org') => {
		const { body } = await (await login(user))
			.get(`/api/pubEdges/${existing.id}`)
			.set('Host', host)
			.expect(200);
		expect(body.id).toEqual(existing.id);
		return body.targetPub;
	};
	expect(await getTargetPub()).toBeUndefined();
	expect(await getTargetPub(sourcePubManager)).toBeUndefined();
	expect(await getTargetPub(superAdmin)).toBeUndefined();
	expect((await getTargetPub(superAdmin, 'www.pubpub.org')).id).toEqual(unreleasedPub.id);
	const { body: updated } = await agent
		.put('/api/pubEdges')
		.send({ pubEdgeId: existing.id, pubIsParent: false })
		.expect(200);
	expect(updated.pubIsParent).toEqual(false);
	expect(updated.targetPub).toBeUndefined();
	await Release.destroy({ where: { pubId: targetPub.id } });
	await existing.update({ targetPubId: targetPub.id });
	expect(await getTargetPub(sourcePubManager)).toBeUndefined();
	await existing.destroy();
});

it('lets a manager create a PubEdge to an external publication', async () => {
	const { sourcePubManager, sourcePub } = models;
	const agent = await login(sourcePubManager);
	const externalPublication = {
		title: 'I am in another journal',
		url: 'https://somewhere.else',
		description: "It's not even on PubPub",
		contributors: ['What are we going to do??'],
		doi: '10.1000/abcd.1234',
	};
	const { body: resultingEdge } = await agent
		.post('/api/pubEdges')
		.send({
			pubId: sourcePub.id,
			relationType: 'comment',
			pubIsParent: false,
			externalPublication,
		})
		.expect(201);
	const resultingExternalPublication = await ExternalPublication.findOne({
		where: { id: resultingEdge.externalPublicationId },
	});
	Object.entries(externalPublication).forEach(([key, value]) =>
		expect(resultingExternalPublication?.[key]).toEqual(value),
	);
	expect(resultingEdge.approvedByTarget).toEqual(false);
});

it('automatically approves edges created by user who can manage both source and target', async () => {
	const { communityManager, sourcePub, anotherPub } = models;
	const agent = await login(communityManager);
	const { body: resultingEdge } = await agent
		.post('/api/pubEdges')
		.send({
			pubId: sourcePub.id,
			relationType: 'review',
			pubIsParent: true,
			targetPubId: anotherPub.id,
		})
		.expect(201);
	expect(resultingEdge.approvedByTarget).toEqual(true);
});

it('Lets a Pub manager update the rank (ordering) of its edges', async () => {
	const { sourcePubManager, sourcePub, anotherPub } = models;
	const existingEdge = await createPubEdge({
		pubId: sourcePub.id,
		targetPubId: anotherPub.id,
		relationType: 'comment',
		pubIsParent: true,
	});
	const agent = await login(sourcePubManager);
	const { body: resultingEdge } = await agent
		.put('/api/pubEdges')
		.send({
			pubEdgeId: existingEdge?.id,
			rank: 'q',
			approvedByTarget: true, // This should be ignored
		})
		.expect(200);
	expect(resultingEdge.approvedByTarget).toEqual(false);
	expect(resultingEdge.rank).toEqual('q');
	// Now expect a failure when trying to update the approval
	await agent
		.put('/api/pubEdges/approvedByTarget')
		.send({
			pubEdgeId: existingEdge?.id,
			approvedByTarget: true,
		})
		.expect(403);
	await existingEdge?.destroy();
});

it('does not let a Pub manager move an edge onto another Pub', async () => {
	const { sourcePubManager, sourcePub, anotherPub, targetPub } = models;
	const existingEdge = await createPubEdge({
		pubId: sourcePub.id,
		targetPubId: anotherPub.id,
		relationType: 'comment',
		pubIsParent: true,
	});
	const agent = await login(sourcePubManager);
	await agent
		.put('/api/pubEdges')
		.send({ pubEdgeId: existingEdge?.id, pubId: targetPub.id })
		.expect(403);
	const edgeNow = await PubEdge.findOne({ where: { id: existingEdge?.id } });
	expect(edgeNow?.pubId).toEqual(sourcePub.id);
	await existingEdge?.destroy();
});

it('lets the manager of a targetPub update approvedByTarget on an edge (but nothing else)', async () => {
	const { anotherPub, anotherPubManager, sourcePub } = models;
	const existingEdge = await createPubEdge({
		pubId: sourcePub.id,
		targetPubId: anotherPub.id,
		relationType: 'comment',
		pubIsParent: true,
	});
	const agent = await login(anotherPubManager);
	await agent
		.put('/api/pubEdges')
		.send({
			pubEdgeId: existingEdge?.id,
			approvedByTarget: true,
			rank: 'zzz',
		})
		.expect(403);
	const { body: resultingEdge } = await agent
		.put('/api/pubEdges/approvedByTarget')
		.send({
			pubEdgeId: existingEdge?.id,
			approvedByTarget: true,
		})
		.expect(200);
	expect(resultingEdge.approvedByTarget).toEqual(true);
});

it('lets a Pub manager destroy a PubEdge', async () => {
	const { anotherPub, anotherPubManager, sourcePub, sourcePubManager } = models;
	const existingEdge = await createPubEdge({
		pubId: sourcePub.id,
		targetPubId: anotherPub.id,
		relationType: 'comment',
		pubIsParent: true,
	});
	const anotherPubAgent = await login(anotherPubManager);
	await anotherPubAgent.delete('/api/pubEdges').send({ pubEdgeId: existingEdge?.id }).expect(403);
	const sourcePubAgent = await login(sourcePubManager);
	await expectCreatedActivityItem(
		sourcePubAgent.delete('/api/pubEdges').send({ pubEdgeId: existingEdge?.id }).expect(200),
	).toMatchObject({
		kind: 'pub-edge-removed',
		actorId: sourcePubManager.id,
		pubId: sourcePub.id,
		payload: { pubEdgeId: existingEdge?.id, target: { pub: { id: anotherPub.id } } },
	});
	const edgeNow = await PubEdge.findOne({ where: { id: existingEdge?.id } });
	expect(edgeNow).toBeNull();
});

it('lets a Pub manager update the direction of a pubEdge', async () => {
	const { anotherPub, sourcePub, sourcePubManager } = models;

	const existingEdge = await createPubEdge({
		pubId: sourcePub.id,
		targetPubId: anotherPub.id,
		relationType: 'comment',
		pubIsParent: true,
	});

	expect(existingEdge.pubIsParent).toEqual(true);
	const sourcePubAgent = await login(sourcePubManager);

	const {
		body: { pubIsParent },
	} = await sourcePubAgent
		.put('/api/pubEdges')
		.send({
			...existingEdge,
			pubEdgeId: existingEdge.id,
			pubIsParent: false,
		})
		.expect(200);

	expect(pubIsParent).toEqual(false);
});
