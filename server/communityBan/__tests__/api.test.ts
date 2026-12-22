import { vi } from 'vitest';

import { Community, CommunityBan, SpamTag, User } from 'server/models';
import { login, modelize, setup, teardown } from 'stubstub';

vi.mock('server/spamTag/notifications/slack', () => ({
	postToSlackAboutCommunityFlag: vi.fn(),
	postToSlackAboutNewUserSpamTag: vi.fn(),
}));

vi.mock('server/spamTag/notifications/email', () => ({
	sendNewSpamTagDevEmail: vi.fn(),
	sendCommunityFlagDevEmail: vi.fn(),
	sendCommunityFlagResolvedEmail: vi.fn(),
}));

const models = modelize`
	User superadmin {
		isSuperAdmin: true
	}
	Community community {
		Collection {
			SubmissionWorkflow workflow {
				enabled: true
				title: "Workflow"
			}
		}
		Pub pub {
			Member {
				permissions: "admin"
				User pubAdmin {}
			}

			Release release {
				historyKey: 10
			}
		}
		Member {
			permissions: "admin"
			User admin {}
		}
		Member {
			permissions: "view"
			User viewer {}
		}
	}
	User targetUser {}
	User flaggedUser {}
	Community otherCommunity {
		Pub {
			Discussion {
				number: 1
				author: flaggedUser
				Visibility {
					access: "members"
				}
				Thread {
					ThreadComment otherComment {
						text: "from another community"
						author: flaggedUser
					}
				}
			}
		}
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
});

teardown(afterAll);

it('allows a community admin to create a moderation ban and auto-creates a spam tag', async () => {
	const { admin, community, targetUser } = models;
	const agent = await login(admin);

	const res = await agent
		.post('/api/communityBans')
		.send({
			userId: targetUser.id,
			communityId: community.id,
			reason: 'spam-content',
			reasonText: 'looks like spam',
		})
		.expect(201);

	expect(res.body.userId).toEqual(targetUser.id);
	expect(res.body.communityId).toEqual(community.id);
	expect(res.body.reason).toEqual('spam-content');
	expect(res.body.status).toEqual('active');
	expect(res.body.spamTagId).toBeTruthy();

	const refreshedUser = await User.findByPk(targetUser.id);
	expect(refreshedUser?.spamTagId).toBeTruthy();
	const tag = await SpamTag.findByPk(res.body.spamTagId);
	expect(tag).toBeTruthy();
	expect(tag?.status).toEqual('unreviewed');
});

it('forbids non-admins from creating a moderation ban', async () => {
	const { viewer, community, targetUser } = models;
	const agent = await login(viewer);

	await agent
		.post('/api/communityBans')
		.send({
			userId: targetUser.id,
			communityId: community.id,
			reason: 'harassment',
		})
		.expect(403);
});

it('allows a community admin to retract their own ban', async () => {
	const { admin, community, targetUser } = models;
	const agent = await login(admin);

	const createRes = await agent
		.post('/api/communityBans')
		.send({
			userId: targetUser.id,
			communityId: community.id,
			reason: 'hateful-language',
		})
		.expect(201);

	const banId = createRes.body.id;

	await agent.put(`/api/communityBans/${banId}`).send({ status: 'retracted' }).expect(200);

	const ban = await CommunityBan.findByPk(banId);
	expect(ban?.status).toEqual('retracted');
});

it('blocks a banned user from creating discussions in that community', async () => {
	const { admin, community, targetUser, pub } = models;
	const adminAgent = await login(admin);

	await adminAgent
		.post('/api/communityBans')
		.send({
			userId: targetUser.id,
			communityId: community.id,
			reason: 'spam-content',
		})
		.expect(201);

	const targetAgent = await login(targetUser);

	// the targetUser should be blocked from creating discussions in this community
	await targetAgent
		.post('/api/discussions')
		.send({
			pubId: pub.id,
			communityId: community.id,
			content: { type: 'doc', content: [] },
			text: 'test',
		})
		.expect(403);
});

it('rejects status updates other than retracted', async () => {
	const { admin, community, targetUser } = models;
	const agent = await login(admin);

	const createRes = await agent
		.post('/api/communityBans')
		.send({
			userId: targetUser.id,
			communityId: community.id,
			reason: 'other',
		})
		.expect(201);

	await agent
		.put(`/api/communityBans/${createRes.body.id}`)
		.send({ status: 'dismissed' })
		.expect(400);

	await agent
		.put(`/api/communityBans/${createRes.body.id}`)
		.send({ status: 'escalated' })
		.expect(400);

	await agent
		.put(`/api/communityBans/${createRes.body.id}`)
		.send({ status: 'retracted' })
		.expect(200);
});

it('retracting a ban re-enables the user to create thread comments', async () => {
	const { admin, community, targetUser, pub } = models;
	const adminAgent = await login(admin);

	await adminAgent
		.post('/api/communityBans')
		.send({
			userId: targetUser.id,
			communityId: community.id,
			reason: 'other',
			reasonText: 'testing retraction',
		})
		.expect(201);

	const activeBans = await CommunityBan.findAll({
		where: {
			userId: targetUser.id,
			communityId: community.id,
			status: 'active',
		},
	});

	expect(activeBans.length).toBeGreaterThan(0);

	await Promise.all(
		activeBans.map((ban) =>
			adminAgent
				.put(`/api/communityBans/${ban.id}`)
				.send({ status: 'retracted' })
				.expect(200),
		),
	);

	const remaining = await CommunityBan.count({
		where: {
			userId: targetUser.id,
			communityId: community.id,
			status: 'active',
		},
	});
	expect(remaining).toEqual(0);

	const targetAgent = await login(targetUser);
	await targetAgent
		.post('/api/discussions')
		.send({
			pubId: pub.id,
			communityId: community.id,
			content: { type: 'doc', content: [] },
			text: 'test',
			// weird, why does the client need to set this?
			visibilityAccess: 'public',
		})
		.expect(201);
});

it('lists bans for community admins without email addresses', async () => {
	const { admin, community, flaggedUser } = models;
	const agent = await login(admin);
	const ban = { userId: flaggedUser.id, communityId: community.id, reason: 'other' };
	await agent.post('/api/communityBans').send(ban).expect(201);
	const { body } = await agent
		.get('/api/communityBans')
		.query({ communityId: community.id })
		.expect(200);
	const listed = body.find((b) => b.userId === flaggedUser.id);
	expect(listed.user.slug).toEqual(flaggedUser.slug);
	expect(JSON.stringify(body)).not.toContain(flaggedUser.email);
	await CommunityBan.destroy({ where: { userId: flaggedUser.id } });
});

it("only accepts the banned user's own comment in the community as a source", async () => {
	const { admin, community, flaggedUser, otherComment } = models;
	const agent = await login(admin);
	await agent
		.post('/api/communityBans')
		.send({
			userId: flaggedUser.id,
			communityId: community.id,
			reason: 'other',
			sourceThreadCommentId: otherComment.id,
		})
		.expect(400);
});

describe('requests from a banned user', () => {
	const send = async (path: string, host: string) => {
		const { community, flaggedUser, pub } = models;
		const agent = await login(flaggedUser);
		return agent
			.post(path)
			.set('Host', host)
			.send({
				pubId: pub.id,
				communityId: community.id,
				content: { type: 'doc', content: [] },
				text: 'test',
				visibilityAccess: 'public',
			});
	};

	beforeAll(async () => {
		const { admin, community, flaggedUser } = models;
		await Community.update(
			{ domain: 'journal.example.org' },
			{ where: { id: community.id }, hooks: false },
		);
		await CommunityBan.create({
			userId: flaggedUser.id,
			communityId: community.id,
			actorId: admin.id,
			reason: 'other',
		});
	});

	it.each([
		['/api/discussions', 'www.pubpub.org'],
		['/API/discussions', 'www.pubpub.org'],
		['/api/Discussions', 'journal.example.org'],
	])('are refused on %s at %s', async (path, host) => {
		expect((await send(path, host)).status).toEqual(403);
	});

	it('are refused for new submissions', async () => {
		const { flaggedUser, workflow } = models;
		const agent = await login(flaggedUser);
		await agent
			.post('/api/submissions')
			.set('Host', 'www.pubpub.org')
			.send({ submissionWorkflowId: workflow.id })
			.expect(403);
	});

	it('are refused on any route at the custom domain', async () => {
		const { flaggedUser } = models;
		const agent = await login(flaggedUser);
		const { body } = await agent
			.post('/api/userDismissable')
			.set('communityhostname', 'journal.example.org')
			.send({ key: 'some-key' })
			.expect(403);
		expect(body.error).toEqual('communityBanned');
	});
});
