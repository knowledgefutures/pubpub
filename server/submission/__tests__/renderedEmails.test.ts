import type { DocJson } from 'types';

import { vi } from 'vitest';

import { SubmissionWorkflow } from 'server/models';
import { getSubmissionById } from 'server/submission/queries';
import { transporter } from 'server/utils/email/transport';
import { modelize, setup, teardown } from 'stubstub';

import { sendSubmissionEmail } from '../emails';

const models = modelize`
	Community community {
		Collection collection {
			SubmissionWorkflow submissionWorkflow {
				title: "A workflow"
				enabled: true
				Submission submission {
					status: "incomplete"
					Pub {
						Member {
							permissions: "manage"
							User submitter {}
						}
					}
				}
			}
		}
	}
`;

const doc = (...content: any[]) =>
	({ type: 'doc', attrs: { meta: {} }, content: [{ type: 'paragraph', content }] }) as DocJson;
const text = (value: string) => ({ type: 'text', text: value });

setup(beforeAll, async () => {
	await models.resolve();
	await SubmissionWorkflow.update(
		{
			receivedEmailText: doc(text('From the workflow'), {
				type: 'equation',
				attrs: { value: 'x', html: '<b>x</b><img src=x onerror=run()>' },
			}),
			targetEmailAddresses: ['a@example.com'],
		},
		{ where: { id: models.submissionWorkflow.id } },
	);
});

teardown(afterAll, () => {
	vi.restoreAllMocks();
});

const getEmailHtml = async (previousStatus: any, status: any) => {
	const sendMail = vi
		.spyOn(transporter, 'sendMail')
		.mockImplementation(() => Promise.resolve({ messageId: 'test-id' }) as any);
	const submission = (await getSubmissionById(models.submission.id))!;
	await sendSubmissionEmail({
		previousStatus,
		submission: { ...submission, status },
		customText: doc(text('From the request')),
	});
	return (sendMail.mock.lastCall![0] as { html: string }).html;
};

describe('sendSubmissionEmail', () => {
	it("uses the workflow's text when a submission is received", async () => {
		const html = await getEmailHtml('incomplete', 'received');
		expect(html).toContain('From the workflow');
		expect(html).not.toContain('From the request');
		expect(html).toContain('<b>x</b>');
		expect(html).not.toContain('onerror');
	});

	it('uses the custom text of a verdict', async () => {
		const html = await getEmailHtml('received', 'accepted');
		expect(html).toContain('From the request');
	});
});
