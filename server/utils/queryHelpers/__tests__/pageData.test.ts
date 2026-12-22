import {
	Collection,
	Community,
	Pub,
	PublicPermissions,
	SubmissionWorkflow,
	User,
	WorkerTask,
} from 'server/models';
import { createPubEdge } from 'server/pubEdge/queries';
import { finishDeferredTasks } from 'server/utils/deferred';
import { login, modelize, setup, stubFirebaseAdmin, teardown } from 'stubstub';

import sanitizeCommunity from '../communitySanitize';

stubFirebaseAdmin();

const models = modelize`
	User superAdmin {
		isSuperAdmin: true
	}
	User author {}
	Community community {
		Member {
			permissions: "admin"
			User admin {}
		}
		Member {
			permissions: "view"
			User viewer {}
		}
		Page privatePage {
			title: "Private page title"
			slug: "private-page"
			isPublic: false
		}
		Page publicPage {
			title: "Public page"
			slug: "public-page"
			isPublic: true
		}
		Collection collection {
			title: "Public collection"
			isPublic: true
			Member {
				permissions: "admin"
				User collectionAdmin {}
			}
			Member {
				permissions: "view"
				User collectionMember {}
			}
			CollectionPub {
				rank: "a"
				Pub releasedPub {
					title: "Released title"
					Release {
						historyKey: 1
					}
					Member {
						permissions: "view"
						User pubMember {}
					}
				}
			}
			CollectionPub {
				rank: "b"
				Pub draftPub {
					title: "Draft title"
					Member {
						permissions: "view"
						User draftMember {}
					}
					PubAttribution {
						user: author
					}
				}
			}
			CollectionPub {
				rank: "c"
				Pub nextPub {
					title: "Next title"
					Release {
						historyKey: 1
					}
				}
			}
		}
		Collection privateCollection {
			title: "Private collection title"
			isPublic: false
			CollectionPub {
				rank: "a"
				releasedPub
			}
		}
		Collection openCollection {
			title: "Private collection with public drafts"
			isPublic: false
		}
		Pub otherDraftPub {
			title: "Other draft title"
			PubAttribution {
				user: author
			}
		}
	}
	Community otherCommunity {
		Member {
			permissions: "admin"
			User otherAdmin {}
		}
		Collection otherCollection {}
		Pub otherPub {
			PubAttribution {
				user: author
			}
		}
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
	const { author, community, releasedPub, draftPub, nextPub } = models;
	await Community.update(
		{ viewHash: 'communityview', editHash: 'communityedit' },
		{ where: { id: community.id } },
	);
	await User.update(
		{ resetHash: 'author-reset-hash', gdprConsent: true },
		{ where: { id: author.id } },
	);
	for (const targetPubId of [draftPub.id, nextPub.id]) {
		// biome-ignore lint/performance/noAwaitInLoops: ranks depend on the previous edge
		await createPubEdge({
			pubId: releasedPub.id,
			targetPubId,
			relationType: 'review',
			pubIsParent: true,
			approvedByTarget: true,
		} as any);
	}
});

teardown(afterAll, async () => {
	await finishDeferredTasks();
});

const hostOf = (community) => `${community.subdomain}.pubpub.org`;

const get = async (
	path: string,
	{ user, community = models.community, status = 200 }: any = {},
) => {
	const agent = await login(user);
	const { text } = await agent.get(path).set('Host', hostOf(community)).expect(status);
	return text;
};

const post = async (path: string, body, { user, community = models.community }: any = {}) => {
	const agent = await login(user);
	const { body: result } = await agent
		.post(path)
		.set('Host', hostOf(community))
		.send(body)
		.expect(200);
	return result;
};

const getMany = (query, options?, pubOptions = {}, alreadyFetchedPubIds: string[] = []) =>
	post('/api/pubs/many', { query, alreadyFetchedPubIds, pubOptions }, options);

const expectNoHashes = (text: string, ...elements) => {
	for (const { viewHash, editHash, reviewHash, commentHash } of elements) {
		for (const hash of [viewHash, editHash, reviewHash, commentHash].filter(Boolean)) {
			expect(text).not.toContain(hash);
		}
	}
};

describe('communities', () => {
	it('are returned without access hashes', async () => {
		const { community } = models;
		for (const path of ['/api/communities', `/api/communities/${community.id}`]) {
			// biome-ignore lint/performance/noAwaitInLoops: two requests
			const text = await get(path);
			expect(text).toContain(community.id);
			expect(text).not.toContain('communityview');
			expect(text).not.toContain('communityedit');
		}
	});

	it('do not have hashes that open their Pubs', async () => {
		const { draftPub } = models;
		const agent = await login();
		for (const accessHash of ['communityview', 'communityedit']) {
			// biome-ignore lint/performance/noAwaitInLoops: two requests
			await agent
				.get('/api/pubHistory')
				.query({ pubId: draftPub.id, historyKey: 0, accessHash })
				.expect(403);
		}
	});
});

describe('collections in page data', () => {
	it('have no access hashes, and no members other than the visitor', async () => {
		const { collection, collectionMember } = models;
		const text = await get('/dash/overview');
		expect(text).toContain('Public collection');
		expectNoHashes(text, collection);
		expect(text).not.toContain(collectionMember.id);
	});

	it('are left out when the visitor can not see them', async () => {
		const { admin, privateCollection, releasedPub } = models;
		const paths = [
			`/public-page?collectionSlug=${privateCollection.slug}`,
			`/pub/${releasedPub.slug}/release/1`,
			`/pub/${releasedPub.slug}/release/1?collectionSlug=${privateCollection.slug}`,
		];
		for (const path of paths) {
			// biome-ignore lint/performance/noAwaitInLoops: a few requests
			expect(await get(path)).not.toContain('Private collection title');
		}
		expect(await get(paths[0], { user: admin })).toContain('Private collection title');
	});

	it('only list Pubs the visitor can see', async () => {
		const { collection, draftPub, nextPub, viewer } = models;
		const path = `/dash/collection/${collection.slug}/overview`;
		const text = await get(path);
		expect(text).toContain(nextPub.id);
		expect(text).not.toContain(draftPub.id);
		expect(await get(path, { user: viewer })).toContain(draftPub.id);
	});

	it('do not extend their rights to other Pubs', async () => {
		const { collection, collectionMember, draftPub, otherDraftPub } = models;
		const { pubsById } = await post(
			`/api/pubs/many?collectionSlug=${collection.slug}`,
			{ query: { limit: 50 }, alreadyFetchedPubIds: [], pubOptions: {} },
			{ user: collectionMember },
		);
		expect(pubsById[draftPub.id].viewHash).toEqual(draftPub.viewHash);
		expect(pubsById[otherDraftPub.id]).toBeUndefined();
	});

	it('do not extend their rights to a profile', async () => {
		const { author, collection, collectionMember } = models;
		const path = `/user/${author.slug}?collectionSlug=${collection.slug}`;
		const text = await get(path, { user: collectionMember });
		expect(text).toContain('Draft title');
		expect(text).not.toContain('Other draft title');
	});

	it('do not extend their rights to community analytics', async () => {
		const { collection, collectionMember } = models;
		for (const path of ['/api/analytics-impact', '/api/impact2']) {
			// biome-ignore lint/performance/noAwaitInLoops: two requests
			await get(`${path}?collectionSlug=${collection.slug}`, {
				user: collectionMember,
				status: 404,
			});
		}
	});

	it('only list community exports for community admins', async () => {
		const { admin, collection, collectionAdmin, community } = models;
		await WorkerTask.create({
			type: 'archive',
			input: { communityId: community.id },
			isProcessing: false,
			output: 'https://assets.pubpub.org/community-archive.zip',
		} as any);
		const path = `/dash/collection/${collection.slug}/settings`;
		expect(await get(path, { user: collectionAdmin })).not.toContain('community-archive');
		expect(await get('/dash/settings', { user: admin })).toContain('community-archive');
	});

	it('do not extend public drafts to other Pubs when they are hidden', async () => {
		const { draftPub, openCollection, releasedPub } = models;
		await PublicPermissions.create({ collectionId: openCollection.id, canViewDraft: true });
		const { pubsById } = await post(`/api/pubs/many?collectionSlug=${openCollection.slug}`, {
			query: { limit: 50 },
			alreadyFetchedPubIds: [],
			pubOptions: {},
		});
		expect(pubsById[releasedPub.id]).toBeDefined();
		expect(pubsById[draftPub.id]).toBeUndefined();
	});

	it('are found by the start of their id when the visitor can see them', async () => {
		const { admin, collection, privateCollection } = models;
		const agent = await login();
		const { headers } = await agent
			.get(`/collection/${collection.id.slice(0, 8)}`)
			.set('Host', hostOf(models.community))
			.expect(302);
		expect(headers.location).toEqual(`/${collection.slug}`);
		await get(`/collection/${privateCollection.id.slice(0, 8)}`, { status: 404 });
		await get(`/collection/${privateCollection.id.slice(0, 8)}`, { user: admin, status: 302 });
		await get('/collection/%25', { status: 404 });
	});
});

describe('dashboard pages', () => {
	it('are not found for Pubs and collections the visitor can not see', async () => {
		const { draftPub, privateCollection, viewer } = models;
		for (const mode of ['discussions', 'reviews', 'impact', 'impact2']) {
			for (const path of [
				`/dash/pub/${draftPub.slug}/${mode}`,
				`/dash/collection/${privateCollection.slug}/${mode}`,
			]) {
				// biome-ignore lint/performance/noAwaitInLoops: a few requests
				const text = await get(path, { status: 404 });
				expect(text).not.toContain('Draft title');
				expect(text).not.toContain('Private collection title');
				await get(path, { user: viewer });
			}
		}
	});

	it('only have analytics for collections in the same community', async () => {
		const { otherCollection, viewer } = models;
		const text = await get(`/api/impact2?collectionId=${otherCollection.id}`, {
			user: viewer,
			status: 404,
		});
		expect(text).toContain('Collection not found');
	});

	it('only show Pages the member can see', async () => {
		const { admin, privatePage, viewer } = models;
		await get(`/dash/pages/${privatePage.slug}`, { user: viewer, status: 404 });
		expect(await get(`/dash/pages/${privatePage.slug}`, { user: admin })).toContain(
			privatePage.viewHash,
		);
	});

	it('only include the link of a public Page for community managers', async () => {
		const { admin, collection, collectionAdmin, publicPage } = models;
		const path = `/dash/pages/${publicPage.slug}?collectionSlug=${collection.slug}`;
		expectNoHashes(await get(path, { user: collectionAdmin }), publicPage);
		expect(await get(path, { user: admin })).toContain(publicPage.viewHash);
	});

	it('leave out a private Page without a link', () => {
		const visiblePages = (viewHash: string | null | undefined, access?: string) =>
			sanitizeCommunity(
				{ collections: [], pages: [{ id: 'page', isPublic: false, viewHash }] },
				{ query: { access } },
				{ id: null },
				{ activePermissions: {} },
			).pages.length;
		expect(visiblePages(undefined)).toBe(0);
		expect(visiblePages(null)).toBe(0);
		expect(visiblePages('', '')).toBe(0);
		expect(visiblePages('link', 'other')).toBe(0);
		expect(visiblePages('link', 'link')).toBe(1);
	});
});

describe('page layouts', () => {
	it('have no access hashes or ids of hidden Pubs', async () => {
		const { draftPub, publicPage, releasedPub, viewer } = models;
		const text = await get('/public-page');
		expectNoHashes(text, publicPage, releasedPub, draftPub);
		const layout = {
			blocks: [{ id: 'block', type: 'pubs', content: { limit: 50 } }],
			alreadyFetchedPubIds: [draftPub.id],
		};
		const { pubIdsByBlockId, pubsById } = await post('/api/layout', layout);
		expect(pubIdsByBlockId.block).toContain(releasedPub.id);
		expect(pubIdsByBlockId.block).not.toContain(draftPub.id);
		expect(JSON.stringify(pubsById)).not.toContain('Draft title');
		const forViewer = await post('/api/layout', layout, { user: viewer });
		expect(forViewer.pubIdsByBlockId.block).toContain(draftPub.id);
	});
});

describe('/api/pubs/many', () => {
	it('only returns connected Pubs the visitor can see, without access hashes', async () => {
		const { draftPub, nextPub, releasedPub, viewer } = models;
		const { pubsById } = await getMany({});
		const { outboundEdges } = pubsById[releasedPub.id];
		expect(outboundEdges.map((edge) => edge.targetPubId)).toEqual([nextPub.id]);
		expectNoHashes(JSON.stringify(pubsById), releasedPub, draftPub, nextPub);
		const forViewer = await getMany({}, { user: viewer });
		expect(
			forViewer.pubsById[releasedPub.id].outboundEdges.map((edge) => edge.targetPubId).sort(),
		).toEqual([draftPub.id, nextPub.id].sort());
	});

	it('only returns members to people with access', async () => {
		const { collectionMember, pubMember, releasedPub, viewer } = models;
		const options = { getMembers: true, getCollections: true };
		const { pubsById } = await getMany({}, {}, options);
		expect(pubsById[releasedPub.id].members).toEqual([]);
		expect(JSON.stringify(pubsById)).not.toContain(collectionMember.id);
		const forViewer = await getMany({}, { user: viewer }, options);
		expect(forViewer.pubsById[releasedPub.id].members.map((member) => member.userId)).toContain(
			pubMember.id,
		);
	});

	it('only finds Pubs by their members for people with access', async () => {
		const { draftMember, draftPub, pubMember, releasedPub, viewer } = models;
		const query = { relatedUserIds: [pubMember.id] };
		expect((await getMany(query)).pubIds).toEqual([]);
		expect((await getMany(query, { user: viewer })).pubIds).toEqual([releasedPub.id]);
		expect((await getMany(query, { user: pubMember })).pubIds).toEqual([releasedPub.id]);
		const ownDrafts = await getMany(
			{ relatedUserIds: [draftMember.id] },
			{ user: draftMember },
		);
		expect(ownDrafts.pubIds).toEqual([draftPub.id]);
	});

	it('only searches Pubs the visitor can see', async () => {
		const { collectionMember, draftPub, viewer } = models;
		const query = { term: 'Draft title', limit: 1 };
		const hidden = await getMany(query, {}, {}, [draftPub.id]);
		expect(hidden).toMatchObject({ pubIds: [], loadedAllPubs: true });
		const forViewer = await getMany(query, { user: viewer });
		expect(forViewer.pubIds.length).toEqual(1);
		const forCollectionMember = await getMany(
			{ term: 'Draft title', limit: 50 },
			{ user: collectionMember },
			{ getCollections: true },
		);
		expect(forCollectionMember.pubIds).toEqual([draftPub.id]);
	});
});

describe('the next Pub in a collection', () => {
	it('is the next released one, without access hashes', async () => {
		const { collection, draftPub, nextPub, releasedPub } = models;
		const path = `/pub/${releasedPub.slug}/release/1`;
		const text = await get(`${path}?readingCollection=${collection.id.slice(0, 8)}`);
		expect(text).toContain('nextCollectionPub');
		expect(text).toContain(nextPub.slug);
		expect(text).not.toContain('Draft title');
		expectNoHashes(text, releasedPub, draftPub, nextPub);
	});
});

describe('scopes', () => {
	it('only accept one id', async () => {
		const { draftPub, otherAdmin, releasedPub } = models;
		const agent = await login(otherAdmin);
		await agent
			.get('/api/pubHistory')
			.query({ pubId: [releasedPub.id, draftPub.id], historyKey: 1 })
			.expect(400);
	});
});

describe('resources', () => {
	it('are only returned to people who can see the Pub or collection', async () => {
		const { draftPub, privateCollection, releasedPub, viewer } = models;
		for (const path of [
			`/api/pubs/${draftPub.id}/resource`,
			`/api/collections/${privateCollection.id}/resource`,
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: a few requests
			await get(path, { status: 404 });
			await get(path, { user: viewer });
		}
		const text = await get(`/api/pubs/${releasedPub.id}/resource`);
		expect(text).toContain('Next title');
		expect(text).not.toContain('Draft title');
		expect(text).not.toContain('Private collection title');
	});
});

describe('user profiles', () => {
	it('contain public fields only', async () => {
		const { author } = models;
		const text = await get(`/user/${author.slug}`);
		expect(text).toContain(author.fullName);
		expect(text).not.toContain('author-reset-hash');
		expect(text).not.toContain('passwordDigest');
		expect(text).not.toContain('resetHashExpiration');
	});

	it('show Pubs in other communities once they are released', async () => {
		const { author, otherAdmin, otherCommunity, superAdmin, viewer } = models;
		const path = `/user/${author.slug}`;
		expect(await get(path, { user: otherAdmin, community: otherCommunity })).not.toContain(
			'Draft title',
		);
		expect(await get(path, { user: viewer })).toContain('Draft title');
		expect(await get(path, { user: superAdmin, community: otherCommunity })).not.toContain(
			'Draft title',
		);
	});
});

describe('subscriptions', () => {
	it('can only be started on Pubs the user can see', async () => {
		const { draftPub, otherAdmin, releasedPub, viewer } = models;
		const subscribe = async (user, pub, status) =>
			(await login(user))
				.put('/api/pubs/subscriptions')
				.send({ pubId: pub.id, status: 'active' })
				.expect(status);
		await subscribe(undefined, releasedPub, 403);
		await subscribe(otherAdmin, draftPub, 403);
		await subscribe(otherAdmin, releasedPub, 200);
		await subscribe(viewer, draftPub, 200);
	});

	it('can be started with a sharing link', async () => {
		const { draftPub, otherCollection, pubMember } = models;
		const agent = await login(pubMember);
		const put = (accessHash) =>
			agent
				.put('/api/pubs/subscriptions')
				.send({ pubId: draftPub.id, status: 'active', accessHash });
		await put(otherCollection.viewHash).expect(403);
		await put(draftPub.commentHash).expect(200);
	});

	it('need one Pub id and a known status', async () => {
		const { draftPub, otherAdmin, releasedPub } = models;
		const agent = await login(otherAdmin);
		const put = (body, status) =>
			agent.put('/api/pubs/subscriptions').send(body).expect(status);
		await put({ pubId: draftPub.id, status: 'muted' }, 200);
		await put({ pubId: draftPub.id, status: 'unchanged' }, 400);
		await put({ pubId: [releasedPub.id, draftPub.id], status: 'active' }, 400);
		await agent
			.put('/api/threads/subscriptions')
			.send({ threadId: [releasedPub.id], status: 'active' })
			.expect(400);
	});
});

describe('collection Pages', () => {
	it('must be in the same community', async () => {
		const { otherAdmin, otherCollection, otherCommunity, privatePage } = models;
		const agent = await login(otherAdmin);
		await agent
			.put('/api/collections')
			.send({
				id: otherCollection.id,
				communityId: otherCommunity.id,
				pageId: privatePage.id,
			})
			.expect(400);
		await agent
			.post('/api/collections')
			.send({
				communityId: otherCommunity.id,
				title: 'With a page',
				kind: 'tag',
				pageId: privatePage.id,
			})
			.expect(400);
		const { pageId } = (await Collection.findByPk(otherCollection.id))!;
		expect(pageId).toBeNull();
	});
});

describe('Pubs with a public draft', () => {
	it('do not include access hashes for visitors', async () => {
		const { otherDraftPub } = models;
		await PublicPermissions.create({ pubId: otherDraftPub.id, canEditDraft: true });
		const text = await get(`/dash/pub/${otherDraftPub.slug}/overview`);
		expect(text).toContain('Other draft title');
		expectNoHashes(text, otherDraftPub);
	});
});

describe('submissions', () => {
	it('do not include the addresses that receive notices', async () => {
		const { collection, draftPub, viewer } = models;
		const workflow = await SubmissionWorkflow.create({
			collectionId: collection.id,
			title: 'Workflow',
			targetEmailAddresses: ['editors@example.com'],
			enabled: true,
			instructionsText: {},
			introText: {},
			acceptedText: {},
			declinedText: {},
			receivedEmailText: {},
		} as any);
		await (await Pub.findByPk(draftPub.id))!.$create('submission', {
			submissionWorkflowId: workflow.id,
			status: 'received',
		});
		const { pubsById } = await getMany({}, { user: viewer }, { getSubmissions: true } as any);
		const { submissionWorkflow } = pubsById[draftPub.id].submission;
		expect(submissionWorkflow.title).toEqual('Workflow');
		expect(submissionWorkflow.targetEmailAddresses).toBeUndefined();
	});
});
