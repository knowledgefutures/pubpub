import dns from 'dns';
import { vi } from 'vitest';

import { getEmptyDoc } from 'client/components/Editor';
import {
	AuthToken,
	Collection,
	Community,
	DepositTarget,
	EmailChangeToken,
	FeatureFlag,
	FtpTarget,
	IntegrationDataOAuth1,
	LandingPageFeature,
	Org,
	OrgMember,
	Page,
	Pub,
	Signup,
	SubmissionWorkflow,
	sequelize,
	UnderlayIntegration,
	User,
	WorkerTask,
	ZoteroIntegration,
} from 'server/models';
import { createPubEdge } from 'server/pubEdge/queries';
import { __appImmutableListenOnly as app } from 'server/server';
import { finishDeferredTasks } from 'server/utils/deferred';
import { login, modelize, setup, teardown } from 'stubstub';

vi.mock('server/utils/firebaseAdmin', async (importOriginal) => ({
	...(await importOriginal<object>()),
	getFirebaseToken: async () => 'firebase-token',
	getPubDraftDoc: async () => ({
		doc: getEmptyDoc(),
		size: 0,
		mostRecentRemoteKey: 0,
		firstTimestamp: 0,
		latestTimestamp: 0,
		historyData: { timestamps: {}, currentKey: 0, latestKey: 0 },
	}),
}));

const models = modelize`
	User author {}
	Community community {
		Member communityAdminMember {
			permissions: "admin"
			User admin {}
		}
		Member {
			permissions: "view"
			User viewer {}
		}
		Page privatePage {
			title: "Private page"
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
			SubmissionWorkflow submissionWorkflow {
				title: "Workflow"
				enabled: true
			}
			Member {
				permissions: "manage"
				User collectionManager {}
			}
			CollectionPub {
				rank: "a"
				Pub releasedPub {
					title: "Released pub"
					Release release {
						historyKey: 1
					}
					PubAttribution attribution {
						user: author
					}
					Member {
						permissions: "manage"
						User pubManager {}
					}
					Discussion discussion {
						number: 1
						author: User discussant {}
						Visibility {
							access: "public"
						}
						Thread {
							ThreadComment {
								author: User commenter {}
							}
						}
					}
					ReviewNew {
						number: 1
						author: User reviewer {}
						Visibility {
							access: "public"
						}
						Thread {}
					}
				}
			}
			CollectionPub {
				rank: "b"
				Pub draftPub {
					title: "Draft pub"
					PubAttribution {
						user: author
					}
				}
			}
			CollectionPub {
				rank: "c"
				Pub nextPub {
					title: "Next pub"
					Release {
						historyKey: 1
					}
				}
			}
		}
		Collection privateCollection {
			title: "Private collection"
			isPublic: false
			CollectionPub {
				rank: "a"
				releasedPub
			}
		}
	}
	Community otherCommunity {
		Member {
			permissions: "admin"
			User stranger {}
		}
		Page otherPage {
			title: "Other page"
			slug: "other-page"
			isPublic: true
		}
		Collection otherCollection {
			title: "Other collection"
			isPublic: true
		}
		Pub otherPub {
			title: "Other pub"
			Release {
				historyKey: 1
			}
		}
	}
`;

type Caller = 'visitor' | 'stranger' | 'viewer' | 'admin';

/** Columns with a value that not every reader may see */
const privateColumns: [any, string[]][] = [
	[Pub, ['viewHash', 'editHash', 'reviewHash', 'commentHash']],
	[Collection, ['viewHash', 'editHash']],
	[Community, ['viewHash', 'editHash']],
	[Page, ['viewHash']],
	[User, ['email', 'hash', 'salt', 'resetHash', 'passwordDigest']],
	[AuthToken, ['hashedToken']],
	[EmailChangeToken, ['newEmail', 'token']],
	[Signup, ['email', 'hash']],
	[SubmissionWorkflow, ['targetEmailAddresses']],
	[DepositTarget, ['username', 'password', 'passwordInitVec']],
	[FtpTarget, ['username', 'password', 'passwordInitVec', 'privateKey', 'privateKeyInitVec']],
	[UnderlayIntegration, ['apiKey', 'apiKeyInitVec']],
	[IntegrationDataOAuth1, ['accessToken']],
];

/** Columns with a similar name that everyone who can see the row may see */
const otherColumns = [
	'AnalyticsEvent.hash',
	'Community.email',
	'Member.subscribedToActivityDigest',
	'Org.email',
	'SubmissionWorkflow.receivedEmailText',
	'UnderlayAssetCache.hash',
	'UnderlayIntegration.lastManifestHash',
	'UnderlayPushEntry.fileHashes',
	'UnderlayPushEntry.recordHashes',
	'User.publicEmail',
	'User.resetHashExpiration',
	'UserNotificationPreferences.receiveDiscussionThreadEmails',
	'ZoteroIntegration.zoteroUsername',
];

type Marker = { value: string; model: string; column: string; id: string; communityId?: string };

const markers: Marker[] = [];

/** Other test files use the same database at the same time, so only touch rows from this file */
const plantMarkers = async (createdIds: string[]) => {
	const m = models;
	const { community, otherCommunity } = m;
	const users = [m.author, m.admin, m.viewer, m.stranger, m.collectionManager, m.pubManager];
	users.push(m.discussant, m.commenter, m.reviewer);
	const ownIds = [...users, community, otherCommunity, m.submissionWorkflow]
		.map((row) => row.id)
		.concat(createdIds);
	const isOwn = (row: any) =>
		ownIds.includes(row.id) || [community.id, otherCommunity.id].includes(row.communityId);
	for (const [model, columns] of privateColumns) {
		// biome-ignore lint/performance/noAwaitInLoops: one model at a time
		const rows = (await model.findAll({ raw: true })).filter(isOwn);
		expect(rows.length, `${model.name} has a row`).toBeGreaterThan(0);
		for (const [index, row] of rows.entries()) {
			const values = Object.fromEntries(
				columns.map((column) => {
					const name = `planted_${model.name}_${column}_${index}_`.toLowerCase();
					return [column, column.toLowerCase().includes('email') ? `${name}@a.su` : name];
				}),
			);
			for (const column of columns) {
				if (model === User && column === 'email') {
					// Sessions find their user by email
					values[column] = row.email;
				}
				markers.push({
					value: values[column],
					model: model.name,
					column,
					id: row.id,
					communityId: model === Community ? row.id : row.communityId,
				});
			}
			// biome-ignore lint/performance/noAwaitInLoops: one row at a time
			await model.update(
				'targetEmailAddresses' in values
					? { targetEmailAddresses: [values.targetEmailAddresses] }
					: values,
				{ where: { id: row.id }, hooks: false, validate: false },
			);
		}
	}
};

const { lookup } = dns;
const examples = {} as Record<'org' | 'task' | 'workflow', string>;
const pubEdgeIds: string[] = [];

setup(beforeAll, async () => {
	await models.resolve();
	const { admin, author, community, draftPub, nextPub, releasedPub, viewer } = models;
	for (const targetPubId of [draftPub.id, nextPub.id, models.otherPub.id]) {
		// biome-ignore lint/performance/noAwaitInLoops: ranks depend on the previous edge
		const { id } = await createPubEdge({
			pubId: releasedPub.id,
			targetPubId,
			relationType: 'review',
			pubIsParent: true,
			approvedByTarget: true,
		} as any);
		pubEdgeIds.push(id);
	}
	const org = await Org.create({
		slug: 'org',
		title: 'Org',
		kfOrgId: 'kf-org',
		isActive: true,
	} as any);
	await Community.update({ orgId: org.id } as any, { where: { id: community.id } });
	for (const { id: userId } of [author, admin]) {
		// biome-ignore lint/performance/noAwaitInLoops: two members
		await OrgMember.create({ orgId: org.id, userId, permissions: 'admin' });
	}
	await FeatureFlag.create({
		name: 'submissions',
		enabledUsersFraction: 1,
		enabledCommunitiesFraction: 1,
	} as any);
	const oauth = await IntegrationDataOAuth1.create({ accessToken: 'token' } as any);
	await ZoteroIntegration.create({
		userId: viewer.id,
		zoteroUserId: '1',
		zoteroUsername: 'zotero',
		integrationDataOAuth1Id: oauth.id,
	} as any);
	const inCommunity = { communityId: community.id };
	await Page.create({
		...inCommunity,
		title: 'Home',
		slug: '',
		isPublic: true,
		layout: [],
	} as any);
	await AuthToken.create({
		...inCommunity,
		userId: admin.id,
		hashedToken: 'hashed',
		lastFour: 'last',
	});
	await DepositTarget.create({ ...inCommunity, doiPrefix: '10.1', service: 'crossref' } as any);
	await FtpTarget.create({ ...inCommunity, name: 'ftp', ftpType: 'sftp' } as any);
	await UnderlayIntegration.create({ ...inCommunity, underlayOrg: 'org' } as any);
	const emailChange = await EmailChangeToken.create({
		userId: viewer.id,
		newEmail: 'new@a.su',
		token: 'token',
		expiresAt: new Date(Date.now() + 1e6),
	});
	const signup = await Signup.create({
		email: 'signup@a.su',
		hash: 'hash',
		completed: false,
	} as any);
	await LandingPageFeature.create({ pubId: releasedPub.id, rank: 'a' } as any);
	await LandingPageFeature.create({
		communityId: community.id,
		rank: 'b',
		payload: { imageUrl: 'https://assets.pubpub.org/a.png', quote: 'Quote' },
	} as any);
	const task = await WorkerTask.create({ type: 'archive', input: inCommunity } as any);
	Object.assign(examples, {
		org: org.id,
		task: task.id,
		workflow: models.submissionWorkflow.id,
	});
	for (const caller of ['admin', 'viewer', 'stranger'] as const) {
		for (const host of Object.values(getHosts(caller))) {
			// biome-ignore lint/performance/noAwaitInLoops: one login at a time
			await (await getAgent(caller)).get('/api/health').set('Host', `${host}.pubpub.org`);
		}
	}
	await finishDeferredTasks();
	await plantMarkers([oauth.id, emailChange.id, signup.id]);
	vi.spyOn(dns, 'lookup').mockImplementation(((host, ...rest: any[]) =>
		host === 'localhost'
			? (lookup as any)(host, ...rest)
			: rest[rest.length - 1](new Error(`No requests to ${host} in tests`))) as any);
});

teardown(afterAll, async () => {
	vi.restoreAllMocks();
	await finishDeferredTasks();
});

/** Values for the parameters of a route */
const getParamValues = (path: string, param: string): string[] => {
	const m = models;
	const pubs = [m.releasedPub, m.draftPub];
	const collections = [m.collection, m.privateCollection];
	const pages = [m.privatePage, m.publicPage];
	const slugs = (items: any[]) => items.map((item) => item.slug);
	const ids = (items: any[]) => items.map((item) => item.id);
	const byPath: [string, string, () => string[]][] = [
		['/api/collections/', 'slugOrId', () => slugs(collections)],
		['/api/pubs/', 'slugOrId', () => slugs(pubs)],
		['/api/pages/', 'slugOrId', () => slugs(pages)],
		['/api/authTokens/', 'id', () => [examples.task]],
		['/api/communities/', 'id', () => ids([m.community])],
		['/api/collectionAttributions/', 'id', () => ids([m.collection])],
		['/api/members/', 'id', () => ids([m.communityAdminMember])],
		['/api/pubAttributions/', 'id', () => ids([m.attribution])],
		['/api/pubEdges/', 'id', () => pubEdgeIds],
		['/api/orgs/slug/', 'slug', () => ['org']],
		['/api/orgs/', 'id', () => [examples.org]],
		['/api/orgs/', 'orgId', () => [examples.org]],
		['/api/communityTemplates/', 'id', () => ids([m.community])],
		['/api/users/', 'id', () => ids([m.author, m.admin])],
		['/org/', 'slug', () => ['org']],
		['/user/', 'slug', () => slugs([m.author, m.admin])],
		['/pub/', 'slug', () => slugs(pubs)],
		['/password-reset/', 'slug', () => slugs([m.author])],
		['/:slug', 'slug', () => slugs(pages)],
	];
	const byParam: Record<string, () => string[]> = {
		pubId: () => ids(pubs),
		pubSlug: () => slugs(pubs),
		collectionId: () => ids(collections),
		collectionSlug: () => slugs(collections),
		communityId: () => ids([m.community]),
		releaseId: () => ids([m.release]),
		discussionId: () => ids([m.discussion]),
		submissionWorkflowId: () => [examples.workflow],
		workerTaskId: () => [examples.task],
		taskId: () => [examples.task],
		releaseNumber: () => ['1'],
		reviewNumber: () => ['1'],
		versionNumber: () => ['1'],
		historyKey: () => ['0'],
		branchShortId: () => ['1'],
		format: () => ['pdf'],
		manageMode: () => ['members'],
		subMode: () => (path.includes('/pages/') ? slugs(pages) : ['details', 'workflow']),
		mode: () => ['pubs'],
		tab: () => ['settings'],
		tabKind: () => ['landingPageFeatures', 'spam', 'users'],
		templateSlug: () => ['signup'],
		termIndex: () => ['0'],
		domain: () => ['a.su'],
		hash: () => ['hash'],
		resetHash: () => ['hash'],
	};
	const values =
		byPath.find(([prefix, name]) => path.startsWith(prefix) && name === param)?.[2] ??
		byParam[param];
	if (!values) {
		throw new Error(`Add example values for :${param} in ${path}`);
	}
	return values();
};

const getQueries = (path: string): Record<string, any>[] => {
	const { collection, community, draftPub, releasedPub } = models;
	const communityId = community.id;
	const include = (...names: string[]) => [{}, { include: JSON.stringify(names) }];
	const pubQueries = [releasedPub, draftPub].map((pub) => ({ pubId: pub.id, communityId }));
	const queries: Record<string, Record<string, any>[]> = {
		'/api/pubs': include(
			'attributions',
			'collectionPubs',
			'community',
			'draft',
			'members',
			'releases',
			'inboundEdges',
			'outboundEdges',
			'reviews',
			'submission',
		),
		'/api/pubs/:slugOrId': include('collectionPubs', 'community', 'members', 'outboundEdges'),
		'/api/collections': include(
			'attributions',
			'collectionPubs',
			'community',
			'members',
			'page',
		),
		'/api/collections/:slugOrId': include('collectionPubs', 'community', 'members', 'page'),
		'/api/pages': include('community'),
		'/api/pages/:slugOrId': include('community'),
		'/api/members': include('user', 'community', 'pub', 'collection'),
		'/api/members/:id': include('user', 'community', 'pub', 'collection'),
		'/api/pubAttributions': include('user', 'pub'),
		'/api/pubAttributions/:id': include('user', 'pub'),
		'/api/collectionAttributions': include('user', 'collection'),
		'/api/collectionPubs': [{ collectionId: collection.id, communityId }],
		'/api/pubHistory': pubQueries.map((query) => ({ ...query, historyKey: 0 })),
		'/api/doiPreview': pubQueries.map((query) => ({ ...query, target: 'pub' })),
		'/api/search': ['pubs', 'communities'].map((mode) => ({ q: 'pub', mode })),
		'/api/search/users': [{ q: 'test' }],
		'/api/search/communities': [{ q: 'community' }],
		'/api/pubEdgeProposal': [
			{ object: `https://${community.subdomain}.pubpub.org/pub/${releasedPub.slug}` },
		],
		'/api/workerTasks': [{ workerTaskId: examples.task }],
		'/api/communityBans': [{ communityId }],
		'/api/userNotifications': [{ limit: 10, offset: 0 }],
		'/api/underlayIntegration': [{ communityId }],
		'/api/underlayIntegration/history': [{ communityId }],
	};
	return queries[path] ?? [{}];
};

const getReadsWithBody = (): [string, Record<string, any>][] => {
	const { collection, community, releasedPub } = models;
	const communityId = community.id;
	const pubOptions = {
		getCollections: true,
		getCommunity: true,
		getDiscussions: true,
		getDraft: true,
		getEdges: 'all',
		getEdgesOptions: {
			includePub: true,
			includeTargetPub: true,
			includeCommunityForPubs: true,
		},
		getExports: true,
		getMembers: true,
		getReviews: true,
		getSubmissions: true,
	};
	const blocks = [{ id: 'block', type: 'pubs', content: { limit: 50 } }];
	return [
		['/api/pubs/many', { query: { limit: 50 }, alreadyFetchedPubIds: [], pubOptions }],
		['/api/layout', { blocks, alreadyFetchedPubIds: [] }],
		...[{}, { collectionId: collection.id }, { pubId: releasedPub.id }].map(
			(scope): [string, Record<string, any>] => [
				'/api/activityItems',
				{ scope: { communityId, ...scope }, limit: 50, offset: 0, filters: [] },
			],
		),
	];
};

/** Signing out, and routes that only pass on what another service answers */
const skippedPaths = ['/api/logout', '/auth/', '/api/editor/embed', '/sitemap'];

const getRoutePaths = (stack: any[], prefix = ''): string[] =>
	stack.flatMap(({ route, handle, regexp }) => {
		if (route) {
			return route.methods.get || route.methods._all
				? [route.path].flat().map((path: string) => prefix + path)
				: [];
		}
		const mountedAt = /^\^\\\/(\w+)/.exec(regexp?.source ?? '')?.[1];
		return handle?.stack
			? getRoutePaths(handle.stack, mountedAt ? `${prefix}/${mountedAt}` : prefix)
			: [];
	});

const fillPath = (route: string): string[] =>
	[...route.matchAll(/:(\w+)/g)].reduce(
		(paths, [placeholder, param]) =>
			paths.flatMap((path) =>
				getParamValues(route, param).map((value) =>
					path.replace(placeholder, encodeURIComponent(value)),
				),
			),
		[route.replace('*', 'x')],
	);

const getAgent = (caller: Caller) => login(caller === 'visitor' ? undefined : models[caller]);

const getHosts = (caller: Caller) => ({
	own: models.community.subdomain,
	main: 'www',
	...(caller === 'stranger' && { other: models.otherCommunity.subdomain }),
});

const toText = (res, callback) => {
	const chunks: Buffer[] = [];
	res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
	res.on('end', () => callback(null, Buffer.concat(chunks).toString()));
};

const canSee = (caller: Caller, { model, column, id, communityId }: Marker) => {
	const isIn = (name: string) => communityId === models[name].id;
	if (model === 'User') {
		return column === 'email' && caller !== 'visitor' && id === models[caller].id;
	}
	if (['Pub', 'Collection', 'Community', 'Page'].includes(model)) {
		return (
			(caller === 'admin' && isIn('community')) ||
			(caller === 'stranger' && isIn('otherCommunity')) ||
			(caller === 'viewer' && model === 'Pub' && column !== 'editHash' && isIn('community'))
		);
	}
	return model === 'SubmissionWorkflow' && caller === 'admin';
};

const findMarkers = async (request) => {
	const { headers, body } = await request.redirects(0).buffer(true).parse(toText);
	const text = `${body} ${JSON.stringify(headers)}`.toLowerCase();
	return markers.filter(({ value }) => text.includes(value));
};

describe('private columns', () => {
	it('are all listed here', () => {
		const listed = privateColumns.flatMap(([model, columns]) =>
			columns.map((column) => `${model.name}.${column}`),
		);
		const matching = Object.values(sequelize.models).flatMap((model: any) =>
			Object.keys(model.getAttributes())
				.filter((name) =>
					/hash|salt|token|secret|password|digest|email|initvec|username|privatekey|apikey/i.test(
						name,
					),
				)
				.map((name) => `${model.name}.${name}`),
		);
		expect(matching.filter((name) => ![...listed, ...otherColumns].includes(name))).toEqual([]);
	});

	const pubLinks = ['Pub.commentHash', 'Pub.reviewHash', 'Pub.viewHash'];
	const allLinks = [
		'Collection.editHash',
		'Collection.viewHash',
		'Page.viewHash',
		'Pub.editHash',
		...pubLinks,
	];
	const callers: [Caller, string[]][] = [
		['visitor', []],
		['stranger', [...allLinks, 'User.email']],
		['viewer', [...pubLinks, 'User.email']],
		['admin', [...allLinks, 'SubmissionWorkflow.targetEmailAddresses', 'User.email']],
	];

	it.each(callers)(
		'are only in answers to a %s who may see them',
		async (caller, expected) => {
			const agent = await getAgent(caller);
			const { community } = models;
			const hosts = getHosts(caller);
			const routes = [...new Set(getRoutePaths((app as any)._router.stack))].filter(
				(path) => !skippedPaths.some((skipped) => path.startsWith(skipped)),
			);
			expect(routes.length).toBeGreaterThan(150);
			const seen = new Set<string>();
			const unexpected = new Set<string>();
			const check = async (label: string, request) => {
				for (const marker of await findMarkers(request)) {
					const name = `${marker.model}.${marker.column}`;
					seen.add(name);
					if (!canSee(caller, marker)) {
						unexpected.add(`${name} in ${label}`);
					}
				}
			};
			for (const route of routes) {
				for (const path of fillPath(route)) {
					for (const query of getQueries(route)) {
						for (const [name, host] of Object.entries(hosts)) {
							const request = agent
								.get(path)
								.query(query)
								.set('Host', `${host}.pubpub.org`);
							// biome-ignore lint/performance/noAwaitInLoops: one request at a time
							await check(`${route} (${name} host)`, request);
						}
					}
				}
			}
			for (const [path, body] of getReadsWithBody()) {
				const request = agent
					.post(path)
					.set('Host', `${community.subdomain}.pubpub.org`)
					.send(body);
				// biome-ignore lint/performance/noAwaitInLoops: one request at a time
				await check(path, request);
			}
			expect([...unexpected]).toEqual([]);
			expect([...seen].sort()).toEqual([...expected].sort());
		},
		600_000,
	);
});
