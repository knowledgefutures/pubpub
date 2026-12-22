import type * as types from 'types';

import * as Sentry from '@sentry/node';

import { iterAllCommunities } from 'server/community/queries';
import { includeUserModel, Member, SpamTag } from 'server/models';
import { renderDigestEmail } from 'server/utils/email';
import { sendEmail } from 'server/utils/email/transport';
import { asyncMap } from 'utils/async';

// This script will generate a maximum of 100 digest emails concurrently,
// hopefully not spiking CPU or memory usage too hard.
async function main() {
	// For each (sensibly-sized) chunk of communities
	for await (const communities of iterAllCommunities(10)) {
		const spamTags = await SpamTag.findAll({
			where: {
				id: communities.flatMap(({ spamTagId }) => spamTagId ?? []),
				status: 'confirmed-spam',
			},
		});
		const spamTagIds = new Set(spamTags.map((tag) => tag.id));
		const activeCommunities = communities.filter(
			({ spamTagId }) => !spamTagId || !spamTagIds.has(spamTagId),
		);
		const tasks = activeCommunities.map((community) => {
			// biome-ignore lint/suspicious/noConsole: shhhhhh
			console.log(`community ${community.subdomain}`);
			// Load all community members who are subscribed to activity digest
			// emails
			const members = Member.findAll({
				where: {
					communityId: community.id,
					subscribedToActivityDigest: true,
					permissions: ['admin', 'manage'],
				},
				include: [includeUserModel({ attributes: ['email'], as: 'user' })],
			}) as Promise<types.DefinitelyHas<Member, 'user'>[]>;
			// For each chunk of those users
			return asyncMap(
				members,
				async ({ user }) => {
					try {
						const email = (user as any).email;
						// biome-ignore lint/suspicious/noConsole: shhhhhh
						console.log(`user ${user.id} ${email}`);
						// Create an activity digest email
						const scope = { communityId: community.id };
						const digest = await renderDigestEmail(community, { scope, user });
						if (digest === null) return;
						await sendEmail({
							to: [email],
							subject: `${community.title} daily activity digest`,
							html: digest,
							replyTo: 'hello@pubpub.org',
						});
					} catch (err) {
						// biome-ignore lint/suspicious/noConsole: shhhhhh
						console.log(`sending email failed: ${err}`);
						Sentry.captureException(err);
					}
				},
				{ concurrency: 10 },
			);
		});

		// Wait for this batch of emails to send.
		await Promise.all(tasks);
	}
}

main()
	.then(() => {
		console.info('Done!');
	})
	.catch((err) => {
		console.error('Failed!');
		console.error(err);
	})
	.finally(() => process.exit(0));
