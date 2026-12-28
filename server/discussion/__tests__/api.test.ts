import uuid from 'uuid';

import { Discussion, Pub, SpamTag, Thread, ThreadComment, User } from 'server/models';
import { expectCreatedActivityItem, login, modelize, setup, teardown } from 'stubstub';

const alreadyAppliedManagedLabel = {
	title: 'I have already been applied',
	publicApply: false,
	id: uuid.v4(),
};

const couldApplyManagedLabel = {
	title: 'You need to be an admin to apply me',
	publicApply: false,
	id: uuid.v4(),
};

const publicLabel = {
	title: 'All discussants can apply this label',
	publicApply: true,
	id: uuid.v4(),
};

const pubLabels = [alreadyAppliedManagedLabel, couldApplyManagedLabel, publicLabel];

const models = modelize`
	Community community {
		Member {
			permissions: "view"
			User communityViewer {}
		}
		Member {
			permissions: "admin"
			User communityAdmin {}
		}
		Pub draftPub {
			Member {
				permissions: "view"
				User pubViewer {}
			}
		}
		Pub releasePub {
			labels: ${pubLabels}
			Release {
				historyKey: 1
			}
			Member {
				permissions: "admin"
				User releasePubAdmin {}
			}
			Member {
				permissions: "manage"
				User releasePubManager {}
			}
			Member {
				permissions: "view"
				User releasePubViewer {}
			}
			Discussion existingDiscussion {
				Visibility {
					access: "public"
				}
				Thread {}
				User discussionCreator {}
				number: 1
				labels: ${[alreadyAppliedManagedLabel.id]}
			}
		}
	}
	User guest {}
`;

setup(beforeAll, async () => {
	await models.resolve();
});

teardown(afterAll);

const makeContent = (text: string) => ({
	type: 'doc',
	attrs: { meta: {} },
	content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const makeDiscussion = ({
	pub,
	visibilityAccess,
	discussionId,
	threadNumber,
	title = 'Uhh yeah a title',
	content = makeContent('Some test content'),
	historyKey = 0,
	...whateverElse
}: {
	pub: { id: string };
	visibilityAccess: string;
	discussionId?: string;
	threadNumber?: number;
	title?: string;
	content?: unknown;
	text?: string;
	historyKey?: number;
	initAnchorData?: {
		from: number;
		to: number;
	};
}) => {
	const { community } = models;
	return {
		discussionId,
		title,
		content,
		pubId: pub.id,
		communityId: community.id,
		threadNumber,
		visibilityAccess,
		historyKey,
		...whateverElse,
	};
};

const makeDiscussionUpdate = ({
	pub,
	discussionId,
	isClosed = undefined,
	labels = undefined,
	title = undefined,
}: {
	pub: { id: string };
	discussionId: string;
	isClosed?: boolean;
	labels?: string[];
	title?: string;
}) => {
	const { community } = models;
	return {
		discussionId,
		communityId: community.id,
		pubId: pub.id,
		title,
		isClosed,
		labels,
	};
};

it('forbids logged-out visitors from making discussions on released pubs', async () => {
	const { releasePub } = models;
	const agent = await login();
	await agent
		.post('/api/discussions')
		.send(makeDiscussion({ pub: releasePub, text: 'Hello world!', visibilityAccess: 'public' }))
		.expect(403);
});

it('forbids guests from making comments with visibilityAccess=members', async () => {
	const { draftPub, guest } = models;
	const agent = await login(guest);
	await agent
		.post('/api/discussions')
		.send(makeDiscussion({ pub: draftPub, text: 'Hello world!', visibilityAccess: 'members' }))
		.expect(403);
});

it.each([
	['a string'],
	[{ type: 'nope' }],
	[
		{
			type: 'doc',
			content: [{ type: 'image', attrs: { caption: 1, url: {} } }, { type: 'nope' }],
		},
	],
])('refuses content that is not a document', async (content) => {
	const { guest, releasePub } = models;
	const agent = await login(guest);
	const count = await Discussion.count({ where: { pubId: releasePub.id } });
	await agent
		.post('/api/discussions')
		.send(makeDiscussion({ pub: releasePub, text: 'Hi', visibilityAccess: 'public', content }))
		.expect(400);
	expect(await Discussion.count({ where: { pubId: releasePub.id } })).toEqual(count);
});

it('forbids guests from making discussions on Pubs they cannot see', async () => {
	const { communityViewer, draftPub, guest } = models;
	const discussion = makeDiscussion({ pub: draftPub, text: 'Hi', visibilityAccess: 'public' });
	await (await login(guest)).post('/api/discussions').send(discussion).expect(403);
	await (await login(communityViewer)).post('/api/discussions').send(discussion).expect(201);
});

it('creates a database entry (and an ActivityItem)', async () => {
	const { guest, releasePub } = models;
	const agent = await login(guest);

	const {
		body: { id: discussionId },
	} = await expectCreatedActivityItem(
		agent
			.post('/api/discussions')
			.send(
				makeDiscussion({
					pub: releasePub,
					text: 'Hello world!',
					visibilityAccess: 'public',
				}),
			)
			.expect(201),
	).toMatchObject({
		actorId: guest.id,
		pubId: releasePub.id,
		kind: 'pub-discussion-comment-added',
		payload: {
			threadComment: {
				text: 'Hello world!',
			},
		},
	});

	const discussion = await Discussion.findOne({ where: { id: discussionId } });
	const relatedThread = await Thread.findOne({
		where: { id: discussion?.threadId },
		include: [{ model: ThreadComment, as: 'comments' }],
	});

	expect(relatedThread?.comments?.[0]?.text).toEqual('Hello world!');
});

it('creates a DiscussionAnchor when initAnchorData is provided', async () => {
	const { guest, releasePub } = models;
	const agent = await login(guest);

	const {
		body: {
			anchors: [anchor],
		},
	} = await agent
		.post('/api/discussions')
		.send(
			makeDiscussion({
				pub: releasePub,
				text: 'Hello world!',
				visibilityAccess: 'public',
				initAnchorData: { from: 10, to: 20 },
				historyKey: 20,
			}),
		)
		.expect(201);
	expect(anchor.selection).toEqual({ type: 'text', anchor: 10, head: 20 });
	expect(anchor.isOriginal).toEqual(true);
});

it('respects client-created discussion IDs', async () => {
	const { guest, releasePub } = models;
	const discussionId = uuid.v4();
	const agent = await login(guest);
	const {
		body: { id: receivedDiscussionId },
	} = await agent
		.post('/api/discussions')
		.send(
			makeDiscussion({
				pub: releasePub,
				discussionId,
				text: 'Hello world!',
				visibilityAccess: 'public',
			}),
		)
		.expect(201);
	expect(receivedDiscussionId).toEqual(discussionId);
});

it('increments thread numbers correctly', async () => {
	const { guest, releasePub } = models;
	const agent = await login(guest);
	const {
		body: { number: threadNumber },
	} = await agent
		.post('/api/discussions')
		.send(
			makeDiscussion({
				pub: releasePub,
				text: "Like if you're watching this in 2019!",
				visibilityAccess: 'public',
			}),
		)
		.expect(201);
	const {
		body: { number: nextThreadNumber },
	} = await agent
		.post('/api/discussions')
		.send(
			makeDiscussion({
				pub: releasePub,
				text: "Like if you're watching this in 2020!",
				visibilityAccess: 'public',
			}),
		)
		.expect(201);
	expect(nextThreadNumber).toEqual(threadNumber + 1);
});

it('does not let random members update discussions', async () => {
	const { releasePubViewer, releasePub, existingDiscussion } = models;
	const agent = await login(releasePubViewer);

	await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				isClosed: true,
			}),
		)
		.expect(403);

	await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				labels: [alreadyAppliedManagedLabel.id, publicLabel.id],
			}),
		)
		.expect(403);

	await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				title: 'Hahahahahahahaha',
			}),
		)
		.expect(403);
});

it('does not return a discussion or drop its labels for people who cannot update it', async () => {
	const { communityViewer, releasePub, existingDiscussion } = models;
	const labels = [alreadyAppliedManagedLabel.id];
	await Discussion.update(
		{ labels: [...labels, publicLabel.id] },
		{ where: { id: existingDiscussion.id } },
	);
	const ids = { pub: releasePub, discussionId: existingDiscussion.id };
	const agents = [await login(), await login(communityViewer)];
	for (const agent of agents) {
		for (const update of [{}, { labels }]) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			const { text } = await agent
				.put('/api/discussions')
				.send(makeDiscussionUpdate({ ...ids, ...update }))
				.expect(403);
			expect(text).not.toContain(existingDiscussion.title);
		}
	}
	const { labels: labelsAfter } = (await Discussion.findByPk(existingDiscussion.id))!;
	expect(labelsAfter).toEqual([...labels, publicLabel.id]);
	await Discussion.update({ labels }, { where: { id: existingDiscussion.id } });
});

it('lets users change the titles of their discussions', async () => {
	const { discussionCreator, releasePub, existingDiscussion } = models;
	const agent = await login(discussionCreator);

	const { body: discussion } = await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				title: 'Different now',
			}),
		)
		.expect(200);

	expect(discussion.title).toEqual('Different now');
});

it('lets users close their discussions, but not re-open them', async () => {
	const { discussionCreator, releasePub, existingDiscussion } = models;
	const agent = await login(discussionCreator);

	const { body: discussion } = await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				isClosed: true,
			}),
		)
		.expect(200);

	expect(discussion.isClosed).toEqual(true);

	await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				isClosed: false,
			}),
		)
		.expect(403);
});

it('lets admins close and open discussions at will', async () => {
	const { releasePubAdmin, releasePub, existingDiscussion } = models;
	const agent = await login(releasePubAdmin);

	const { body: discussion } = await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				isClosed: false,
			}),
		)
		.expect(200);

	expect(discussion.isClosed).toEqual(false);

	const { body: discussionAgain } = await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				isClosed: true,
			}),
		)
		.expect(200);

	expect(discussionAgain.isClosed).toEqual(true);
});

it('lets users apply public labels to their discussions', async () => {
	const { discussionCreator, releasePub, existingDiscussion } = models;
	const agent = await login(discussionCreator);
	const targetLabels = [alreadyAppliedManagedLabel.id, publicLabel.id];

	const { body: discussion } = await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				labels: targetLabels,
			}),
		)
		.expect(200);

	expect(discussion.labels).toEqual(targetLabels);
});

it('forbids users from applying managed labels to their discussions', async () => {
	const { discussionCreator, releasePub, existingDiscussion } = models;
	const agent = await login(discussionCreator);
	const targetLabels = [alreadyAppliedManagedLabel.id, couldApplyManagedLabel.id];

	await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				labels: targetLabels,
			}),
		)
		.expect(403);
});

it('lets admins apply managed labels to discussions', async () => {
	const { releasePubAdmin, releasePub, existingDiscussion } = models;
	const agent = await login(releasePubAdmin);
	const targetLabels = [alreadyAppliedManagedLabel.id, couldApplyManagedLabel.id];

	const { body: discussion } = await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				labels: targetLabels,
			}),
		)
		.expect(200);

	expect(discussion.labels).toEqual(targetLabels);
});

it('forbids users from removing managed labels from their discussions', async () => {
	const { discussionCreator, releasePub, existingDiscussion } = models;
	const agent = await login(discussionCreator);

	const discussionCurrently = await Discussion.findOne({ where: { id: existingDiscussion.id } });
	expect(discussionCurrently?.labels?.includes(alreadyAppliedManagedLabel.id));

	await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				labels: [],
			}),
		)
		.expect(403);
});

it('lets admins remove managed labels from discussions', async () => {
	const { releasePubAdmin, releasePub, existingDiscussion } = models;
	const agent = await login(releasePubAdmin);
	const targetLabels = [];

	const discussionCurrently = await Discussion.findOne({ where: { id: existingDiscussion.id } });
	expect(discussionCurrently?.labels?.includes(alreadyAppliedManagedLabel.id));

	const { body: discussion } = await agent
		.put('/api/discussions')
		.send(
			makeDiscussionUpdate({
				pub: releasePub,
				discussionId: existingDiscussion.id,
				labels: targetLabels,
			}),
		)
		.expect(200);

	expect(discussion.labels).toEqual(targetLabels);
});

it('bans new accounts that post discussion starter comments with links', async () => {
	const { guest, releasePub } = models;
	const agent = await login(guest);
	await agent
		.post('/api/discussions')
		.send(
			makeDiscussion({
				pub: releasePub,
				text: 'Visit https://spam.example now',
				visibilityAccess: 'public',
			}),
		)
		.expect(403);
	const user = await User.findOne({
		where: { id: guest.id },
		include: [{ model: SpamTag, as: 'spamTag' }],
	});
	expect(user?.spamTag?.status).toEqual('confirmed-spam');
	const newAccountLinkCommentTriggers = (user?.spamTag?.fields as any)
		?.newAccountLinkCommentTriggers;
	expect(newAccountLinkCommentTriggers?.length).toEqual(1);
	expect(newAccountLinkCommentTriggers?.[0]).toMatchObject({
		source: 'discussion',
		value: 'https://spam.example',
	});
});

it('lets logged-out visitors make discussions with the comment link only', async () => {
	const { releasePub } = models;
	await Pub.update({ commentHash: 'commentlink' }, { where: { id: releasePub.id } });
	const agent = await login();
	const discussion = makeDiscussion({
		pub: releasePub,
		text: 'Hello world!',
		visibilityAccess: 'public',
	});
	await agent
		.post('/api/discussions/fromForm')
		.send({ ...discussion, commentAccessHash: 'something else' })
		.expect(403);
	const { body } = await agent
		.post('/api/discussions/fromForm')
		.send({ ...discussion, commentAccessHash: 'commentlink', commenterName: 'Visitor' })
		.expect(201);
	expect(body.commenter.name).toEqual('Visitor');
});

it('has logged-out visitors make discussions through the form', async () => {
	const { releasePub } = models;
	await Pub.update({ commentHash: 'commentlink' }, { where: { id: releasePub.id } });
	const agent = await login();
	const discussion = makeDiscussion({
		pub: releasePub,
		text: 'Hello world!',
		visibilityAccess: 'public',
	});
	await agent
		.post('/api/discussions')
		.send({ ...discussion, commentAccessHash: 'commentlink' })
		.expect(403);
});
