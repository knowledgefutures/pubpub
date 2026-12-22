import {
	CustomScript,
	Discussion,
	ReviewNew,
	Submission,
	SubmissionWorkflow,
	ThreadComment,
} from 'server/models';
import { login, modelize, setup, teardown } from 'stubstub';

const models = modelize`
	User superAdmin {
		isSuperAdmin: true
	}
	Community community {
		Member {
			permissions: "admin"
			User admin {}
		}
		Collection collection {
			SubmissionWorkflow workflow {
				enabled: true
				title: "Workflow"
				Submission submission {
					status: "received"
					Pub submissionPub {}
				}
			}
		}
		Pub pub {
			Discussion discussion {
				number: 1
				author: admin
				Visibility {
					access: "public"
				}
				Thread thread {
					ThreadComment comment {
						text: "original"
						author: admin
					}
				}
			}
			ReviewNew review {
				number: 1
				title: "original"
				author: admin
				Visibility {
					access: "members"
				}
				Thread {}
			}
		}
	}
	Community otherCommunity {
		Member {
			permissions: "admin"
			User otherAdmin {}
		}
		Collection otherCollection {
			SubmissionWorkflow otherWorkflow {
				enabled: true
				title: "Other workflow"
				Submission otherSubmission {
					status: "received"
					Pub otherSubmissionPub {}
				}
			}
		}
		Pub otherPub {
			Discussion otherDiscussion {
				number: 1
				author: otherAdmin
				Visibility {
					access: "public"
				}
				Thread otherThread {
					ThreadComment otherComment {
						text: "original"
						author: otherAdmin
					}
				}
			}
		}
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
	await CustomScript.create({
		communityId: models.community.id,
		type: 'css',
		content: 'original',
	});
});

teardown(afterAll);

const getRequests = (): Record<string, [method: string, path: string, body: any]> => {
	const {
		collection,
		comment,
		community,
		discussion,
		otherCollection,
		otherComment,
		otherCommunity,
		otherDiscussion,
		otherPub,
		otherSubmission,
		otherThread,
		pub,
		review,
		submission,
	} = models;
	const pubId = [pub.id, otherPub.id];
	const communityId = otherCommunity.id;
	const id = [submission.id, otherSubmission.id];
	const collectionId = [collection.id, otherCollection.id];
	return {
		'custom script': [
			'post',
			'/api/customScripts',
			{ communityId: [community.id, communityId], type: 'css', content: 'changed' },
		],
		'thread comment': [
			'put',
			'/api/threadComment',
			{
				communityId,
				pubId: otherPub.id,
				parentId: otherDiscussion.id,
				threadId: otherThread.id,
				threadCommentId: [comment.id, otherComment.id],
				text: 'changed',
			},
		],
		discussion: [
			'put',
			'/api/discussions',
			{
				communityId,
				pubId,
				discussionId: [discussion.id, otherDiscussion.id],
				title: 'changed',
			},
		],
		'review update': [
			'put',
			'/api/reviews',
			{ communityId, pubId, reviewId: review.id, title: 'changed' },
		],
		'review removal': ['delete', '/api/reviews', { communityId, pubId, reviewId: review.id }],
		reviewer: ['post', '/api/reviewer', { communityId, pubId, id: review.id, name: 'changed' }],
		'submission update': ['put', '/api/submissions', { id, status: 'accepted' }],
		'submission removal': ['delete', '/api/submissions', { id }],
		'workflow update': [
			'put',
			'/api/submissionWorkflows',
			{ collectionId, title: 'changed', targetEmailAddresses: ['changed@example.com'] },
		],
		'workflow removal': [
			'delete',
			'/api/submissionWorkflows',
			{ collectionId, id: models.workflow.id },
		],
		zotero: ['delete', '/api/integrationDataOAuth1', { id }],
		deposit: ['post', '/api/doi', { target: 'pub', communityId, pubId }],
	};
};

it.each([
	'custom script',
	'thread comment',
	'discussion',
	'review update',
	'review removal',
	'reviewer',
	'submission update',
	'submission removal',
	'workflow update',
	'workflow removal',
	'zotero',
	'deposit',
])('accepts one id per field for: %s', async (name) => {
	const { collection, comment, community, discussion, otherAdmin, review, submission } = models;
	const [method, path, body] = getRequests()[name];
	const agent = await login(otherAdmin);
	await agent[method](path).send(body).expect(400);

	const script = await CustomScript.findOne({ where: { communityId: community.id } });
	expect(script?.content).toEqual('original');
	expect((await ThreadComment.findByPk(comment.id))?.text).toEqual('original');
	expect((await Discussion.findByPk(discussion.id))?.title).not.toEqual('changed');
	expect((await ReviewNew.findByPk(review.id))?.title).toEqual('original');
	expect((await Submission.findByPk(submission.id))?.status).toEqual('received');
	const workflow = await SubmissionWorkflow.findOne({ where: { collectionId: collection.id } });
	expect(workflow?.title).toEqual('Workflow');
});

it('accepts one id per field in query strings and staff routes', async () => {
	const { community, otherAdmin, otherCommunity, superAdmin } = models;
	const agent = await login(otherAdmin);
	await agent
		.get('/api/communityBans')
		.query({ communityId: [community.id, otherCommunity.id] })
		.expect(400);
	await agent.get('/api/communityBans').query({ communityId: otherCommunity.id }).expect(200);
	const staffAgent = await login(superAdmin);
	await staffAgent
		.post('/api/superadmin/doi-redeposit')
		.send({ communityId: { 'a::b': community.id } })
		.expect(400);
});
