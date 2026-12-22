import type { Community } from 'server/models';

/** Whether a community, loaded with its spam tag, has no review outstanding against it. */
export const isCommunityApproved = (community: Pick<Community, 'spamTag'>) =>
	!community.spamTag || community.spamTag.status === 'confirmed-not-spam';
