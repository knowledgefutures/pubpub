import { Collection, Community, SpamTag } from 'server/models';
import { isCommunityApproved } from 'server/spamTag/isCommunityApproved';
import { ForbiddenError } from 'server/utils/errors';
import { getScope } from 'server/utils/queryHelpers';

export const getPermissions = async ({ pubId, collectionId, userId, communityId }) => {
	if (!userId || !communityId) {
		return {};
	}

	if (collectionId && !(await Collection.count({ where: { id: collectionId, communityId } }))) {
		return {};
	}

	const {
		activePermissions: { canAdminCommunity },
	} = await getScope({
		communityId,
		collectionId,
		pubId,
		loginId: userId,
	});

	return {
		pub: canAdminCommunity,
		collection: canAdminCommunity,
	};
};

export const assertCommunityApprovedForDoi = async (communityId: string) => {
	const community = await Community.findByPk(communityId, {
		include: [{ model: SpamTag, as: 'spamTag' }],
	});
	if (community && !isCommunityApproved(community)) {
		throw new ForbiddenError(
			new Error('DOI minting is not available until your community has been approved.'),
		);
	}
};
