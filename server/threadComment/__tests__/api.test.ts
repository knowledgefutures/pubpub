import { Pub, PublicPermissions, SpamTag, User } from 'server/models';
import { expectCreatedActivityItem, login, modelize, setup, teardown } from 'stubstub';

const models = modelize`
    Community community {
        Member {
            permissions: "view"
            User communityViewer {}
        }
        Member {
            permissions: "view"
            User chattyUser {}
        }
        Member {
            permissions: "view"
            User someMember {}
        }
        Pub pub {
            Member {
                permissions: "admin"
                User pubAdmin {}
            }
            Discussion publicDiscussion {
                number: 1
                author: chattyUser
                Visibility {
                    access: "public"
                }
                Thread publicThread {}
            }
            Discussion otherPublicDiscussion {
                number: 2
                author: chattyUser
                Visibility {
                    access: "public"
                }
                Thread otherPublicThread {}
            }
            Discussion membersDiscussion {
                number: 3
                author: chattyUser
                Visibility {
                    access: "members"
                }
                Thread membersThread {
                    ThreadComment existingComment {
                        author: chattyUser
                    }
                }
            }
            Discussion lockedDiscussion {
                number: 3
                author: chattyUser
                Visibility {
                    access: "members"
                }
                Thread lockedThread {
                    isLocked: true
                }
            }
        }
    }
    User guest {}
    Community otherCommunity {
        Member {
            permissions: "admin"
            User otherCommunityAdmin {}
        }
    }
    User willBeSubscribed {
        UserNotificationPreferences {
            subscribeToPubsAsContributor: true
        }
    }
    User willNotBeSubscribed {
        UserNotificationPreferences {
            subscribeToPubsAsContributor: false
        }
    }
`;

setup(beforeAll, async () => {
	await models.resolve();
});

teardown(afterAll);

const createThreadComment = ({
	thread,
	discussion = null,
	threadComment = null,
	text = 'Some text',
}: {
	thread: any;
	discussion?: any;
	threadComment?: any;
	text?: string;
}) => {
	const { community, pub } = models;
	return {
		threadId: thread.id,
		pubId: pub.id,
		communityId: community.id,
		text,
		content: {},
		...(threadComment && { threadCommentId: threadComment.id }),
		...(discussion && { parentId: discussion.id }),
	};
};

it('checks that the provided thread and parent model are related', async () => {
	const { guest, publicDiscussion, otherPublicThread } = models;
	const agent = await login(guest);
	await agent
		.post('/api/threadComment')
		.send(
			createThreadComment({
				discussion: publicDiscussion,
				thread: otherPublicThread,
			}),
		)
		.expect(403);
});

it('allows guests to add to a Discussion with visibility=public', async () => {
	const { guest, publicDiscussion, publicThread, pub } = models;
	const agent = await login(guest);
	const { body: threadComment } = await expectCreatedActivityItem(
		agent
			.post('/api/threadComment')
			.send(
				createThreadComment({
					discussion: publicDiscussion,
					thread: publicThread,
					text: 'Ah, nevertheless',
				}),
			)
			.expect(201),
	).toMatchResultingObject((response) => ({
		kind: 'pub-discussion-comment-added',
		pubId: pub.id,
		payload: {
			threadId: publicThread.id,
			threadComment: { id: response.body.id, text: 'Ah, nevertheless' },
		},
	}));
	expect(threadComment.text).toEqual('Ah, nevertheless');
	expect(threadComment.threadId).toEqual(publicThread.id);
});

it('forbids guests from adding comments to threads with visibility=members', async () => {
	const { guest, membersDiscussion, membersThread } = models;
	const agent = await login(guest);
	await agent
		.post('/api/threadComment')
		.send(
			createThreadComment({
				discussion: membersDiscussion,
				thread: membersThread,
			}),
		)
		.expect(403);
});

it('does not take an empty comment hash as access to a Pub without one', async () => {
	const { pub, guest, membersDiscussion, membersThread } = models;
	const { commentHash } = pub;
	await Pub.update({ commentHash: null }, { where: { id: pub.id } });
	const agent = await login(guest);
	const body = {
		...createThreadComment({ discussion: membersDiscussion, thread: membersThread }),
		commentAccessHash: null,
	};
	await agent.post('/api/threadComment').send(body).expect(403);
	await agent.post('/api/discussions').send(body).expect(403);
	await Pub.update({ commentHash }, { where: { id: pub.id } });
});

it('follows the community setting for who can discuss', async () => {
	const { community, guest, someMember, publicDiscussion, publicThread } = models;
	const communityId = community.id;
	await PublicPermissions.create({
		communityId,
		discussionCreationAccess: 'contributors-members',
	});
	const body = createThreadComment({ discussion: publicDiscussion, thread: publicThread });
	await (await login(guest)).post('/api/threadComment').send(body).expect(403);
	await (await login(someMember)).post('/api/threadComment').send(body).expect(201);
	await PublicPermissions.destroy({ where: { communityId } });
});

it('records signed-in users as the author whatever name they send', async () => {
	const { guest, publicDiscussion, publicThread } = models;
	const agent = await login(guest);
	const { body } = await agent
		.post('/api/threadComment')
		.send({
			...createThreadComment({ discussion: publicDiscussion, thread: publicThread }),
			commenterName: 'Someone else',
		})
		.expect(201);
	expect(body.author.id).toEqual(guest.id);
	expect(body.commenter).toEqual(null);
});

it('allows members to add to threads with visibility=members', async () => {
	const { someMember, membersDiscussion, membersThread } = models;
	const agent = await login(someMember);
	await agent
		.post('/api/threadComment')
		.send(
			createThreadComment({
				discussion: membersDiscussion,
				thread: membersThread,
			}),
		)
		.expect(201);
});

it('forbids adding comments to locked threads', async () => {
	const { someMember, lockedDiscussion, lockedThread } = models;
	const agent = await login(someMember);
	await agent
		.post('/api/threadComment')
		.send(
			createThreadComment({
				discussion: lockedDiscussion,
				thread: lockedThread,
			}),
		)
		.expect(403);
});

it("prevents users from editing others' comments", async () => {
	const { someMember, existingComment, membersDiscussion, membersThread } = models;
	const agent = await login(someMember);
	await agent
		.put('/api/threadComment')
		.send(
			createThreadComment({
				discussion: membersDiscussion,
				thread: membersThread,
				threadComment: existingComment,
				text: 'Actually I agree now',
			}),
		)
		.expect(403);
});

it('allows users to edit their own comments', async () => {
	const { chattyUser, existingComment, membersDiscussion, membersThread } = models;
	const agent = await login(chattyUser);
	const { body: threadComment } = await agent
		.put('/api/threadComment')
		.send(
			createThreadComment({
				discussion: membersDiscussion,
				thread: membersThread,
				threadComment: existingComment,
				text: 'Actually I agree now',
			}),
		)
		.expect(200);
	expect(threadComment.text).toEqual('Actually I agree now');
});

it('allows admins to edit users comments', async () => {
	const { pubAdmin, existingComment, membersDiscussion, membersThread } = models;
	const agent = await login(pubAdmin);
	const { body: threadComment } = await agent
		.put('/api/threadComment')
		.send(
			createThreadComment({
				discussion: membersDiscussion,
				thread: membersThread,
				threadComment: existingComment,
				text: "I eat bees. They're delicious",
			}),
		)
		.expect(200);
	expect(threadComment.text).toEqual("I eat bees. They're delicious");
});

it('bans new accounts that post thread comments with links', async () => {
	const { guest, publicDiscussion, publicThread } = models;
	const agent = await login(guest);
	await agent
		.post('/api/threadComment')
		.send(
			createThreadComment({
				discussion: publicDiscussion,
				thread: publicThread,
				text: 'Visit https://spam.example now',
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
		source: 'thread-comment',
		value: 'https://spam.example',
	});
});

it('refuses an edit whose content is not a document', async () => {
	const { chattyUser, membersDiscussion, membersThread, existingComment } = models;
	const agent = await login(chattyUser);
	const request = createThreadComment({
		discussion: membersDiscussion,
		thread: membersThread,
		threadComment: existingComment,
	});
	await agent
		.put('/api/threadComment')
		.send({ ...request, content: { type: 'nope' } })
		.expect(400);
	await agent.put('/api/threadComment').send(request).expect(200);
});

it('lets logged-out visitors reply with the comment link only', async () => {
	const { pub, publicDiscussion, publicThread } = models;
	const agent = await login();
	const body = createThreadComment({ discussion: publicDiscussion, thread: publicThread });
	await agent
		.post('/api/threadComment/fromForm')
		.send({ ...body, commentAccessHash: 'something else' })
		.expect(403);
	const { commentHash } = (await Pub.findByPk(pub.id, { attributes: ['commentHash'] }))!;
	await agent
		.post('/api/threadComment/fromForm')
		.send({ ...body, commentAccessHash: commentHash })
		.expect(201);
});

it('has logged-out visitors reply through the form', async () => {
	const { pub, publicDiscussion, publicThread } = models;
	const { commentHash } = (await Pub.findByPk(pub.id, { attributes: ['commentHash'] }))!;
	const agent = await login();
	const body = createThreadComment({ discussion: publicDiscussion, thread: publicThread });
	await agent
		.post('/api/threadComment')
		.send({ ...body, commentAccessHash: commentHash })
		.expect(403);
});
