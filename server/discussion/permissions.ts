import { getFeatureFlagForUserAndCommunity } from 'server/featureFlag/queries';
import { Discussion, Pub } from 'server/models';
import { canViewPub } from 'server/pub/permissions';
import { getScope } from 'server/utils/queryHelpers';
import { expect } from 'utils/assert';

export const getCreatePermission = async ({
	userId,
	pubId,
	communityId,
	accessHash,
	visibilityAccess,
	commentAccessHash,
}) => {
	const pub = await Pub.findOne({ where: { id: pubId }, attributes: ['id', 'commentHash'] });
	const hasAccessHash = !!commentAccessHash && pub?.commentHash === commentAccessHash;
	if (!userId && !hasAccessHash) {
		return false;
	}

	const [scopeData] = await Promise.all([
		getScope({
			communityId,
			pubId,
			loginId: userId,
			accessHash,
		}),
	]);

	const { canView, canCreateDiscussions } = scopeData.activePermissions;
	const nonMembersVisibility = visibilityAccess && visibilityAccess !== 'members';

	if (canView || hasAccessHash) {
		return true;
	}
	return (
		canCreateDiscussions &&
		nonMembersVisibility &&
		(await canViewPub({ userId, pubId, accessHash }))
	);
};

export const getUpdatePermissions = async ({ discussionId, userId, pubId, communityId }) => {
	if (!userId) {
		return { canUpdate: false };
	}

	const {
		activePermissions: { canAdmin },
	} = await getScope({
		communityId,
		pubId,
		loginId: userId,
	});

	const discussionData = expect(
		await Discussion.findOne({
			where: { id: discussionId, pubId },
		}),
	);

	const isAuthor = discussionData.userId === userId;
	const hasBasicPermissions = isAuthor || canAdmin;

	return {
		canUpdate: hasBasicPermissions,
		canTitle: hasBasicPermissions,
		canApplyPublicLabels: hasBasicPermissions,
		canApplyManagedLabels: canAdmin,
		canClose: hasBasicPermissions,
		canReopen: canAdmin,
	};
};

export const canReleaseDiscussions = async ({
	userId,
	pubId,
}: {
	userId: string;
	pubId: string;
}) => {
	const {
		elements: {
			activeCommunity: { id: communityId },
		},
		activePermissions: { canManage },
	} = await getScope({ pubId, loginId: userId });
	const isEnabled = await getFeatureFlagForUserAndCommunity(
		userId,
		communityId,
		'releaseDiscussionsDialog',
	);
	return canManage && isEnabled;
};
