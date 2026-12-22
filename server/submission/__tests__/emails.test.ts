import type { DocJson } from 'types';

import { vi } from 'vitest';

import { SpamTag, Submission, SubmissionWorkflow } from 'server/models';
import { addSpamTagToCommunity } from 'server/spamTag/communityQueries';
import { modelize, setup, teardown } from 'stubstub';

import { sendSubmissionEmail } from '../emails';
import { getSubmissionById } from '../queries';

const { sendEmail } = vi.hoisted(() => ({ sendEmail: vi.fn() }));

vi.mock('server/utils/email', () => ({ sendEmail }));

const models = modelize`
	Community community {
		Collection {
			title: "Spring Submissions"
			SubmissionWorkflow workflow {
				enabled: true
				title: "Workflow"
				targetEmailAddresses: ${['editor@example.com', 'editor2@example.com']}
				Submission submission {
					status: "received"
					Pub {
						Member {
							permissions: "manage"
							User submitter {}
						}
						Member {
							permissions: "view"
							User coauthor {}
						}
					}
				}
			}
		}
	}
`;

const createDoc = (text: string): DocJson => ({
	type: 'doc',
	attrs: { meta: {} },
	content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const send = async (
	previousStatus: 'incomplete' | 'received' = 'incomplete',
	customText?: DocJson,
) => {
	sendEmail.mockClear();
	await sendSubmissionEmail({
		previousStatus,
		submission: (await getSubmissionById(models.submission.id))!,
		customText,
	});
	return sendEmail.mock.calls.map(([options]) => options);
};

setup(beforeAll, async () => {
	await models.resolve();
	await SubmissionWorkflow.update(
		{ receivedEmailText: createDoc('Some custom text') },
		{ where: { id: models.workflow.id } },
	);
});

teardown(afterAll);

it('sends each recipient a separate message', async () => {
	const { submitter, coauthor } = models;
	const sent = await send();
	const addresses = [
		submitter.email,
		coauthor.email,
		'editor@example.com',
		'editor2@example.com',
	];
	expect(sent.map(({ to }) => to[0])).toEqual(expect.arrayContaining(addresses));
	for (const { to, cc, bcc, html } of sent) {
		expect(to).toHaveLength(1);
		expect(cc).toBeUndefined();
		expect(bcc).toBeUndefined();
		expect(html).toContain('Some custom text');
		expect(html).not.toContain('@example.com');
	}
});

it('leaves out custom text until the community is approved', async () => {
	const spamTag = await addSpamTagToCommunity(models.community.id);
	await SpamTag.update({ status: 'unreviewed' }, { where: { id: spamTag.id } });
	for (const { html } of await send()) {
		expect(html).toContain('has been received');
		expect(html).not.toContain('Some custom text');
	}
	await SpamTag.update({ status: 'confirmed-not-spam' }, { where: { id: spamTag.id } });
	expect((await send())[0].html).toContain('Some custom text');
});

it('uses the text sent with the request only for a verdict', async () => {
	const verdictText = createDoc('Some verdict text');
	expect((await send('incomplete', verdictText))[0].html).not.toContain('Some verdict text');
	const where = { id: models.submission.id };
	await Submission.update({ status: 'accepted' }, { where });
	expect((await send('received', verdictText))[0].html).toContain('Some verdict text');
	await Submission.update({ status: 'received' }, { where });
});
