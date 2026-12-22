import type * as types from 'types';

import { Discussion, Pub, ReviewNew, Thread, Visibility } from 'server/models';
import { getViewerInCommunity } from 'server/requestLimits';
import { filterUsersAcceptedByVisibility } from 'server/visibility/queries';

type FilterUsersOptions = {
	userIds: string[];
	threadId: string;
};

export const getParentModelForThread = async <AssociatedModels = {}>(
	threadId: string,
	queryOptions: any = {},
) => {
	const [discussion, review] = await Promise.all([
		Discussion.findOne({ where: { threadId }, ...queryOptions }),
		ReviewNew.findOne({ where: { threadId }, ...queryOptions }),
	]);
	if (discussion) {
		return { type: 'discussion', value: discussion as typeof discussion & AssociatedModels };
	}
	if (review) {
		return { type: 'review', value: review as typeof review & AssociatedModels };
	}
	return null;
};

export const filterUsersWhoCanSeeThread = async (
	options: FilterUsersOptions,
): Promise<string[]> => {
	const { userIds, threadId } = options;

	const parent = await getParentModelForThread<{
		visibility: types.Visibility;
		pub: types.Pub;
	}>(threadId, {
		include: [
			{ model: Visibility, as: 'visibility' },
			{ model: Pub, as: 'pub' },
		],
	});

	if (parent) {
		const { visibility, pub } = parent.value;
		const viewerIds = await Promise.all(
			userIds.map((userId) => getViewerInCommunity(userId, pub.communityId)),
		);
		return filterUsersAcceptedByVisibility({
			visibility,
			scope: { pubId: pub.id, communityId: pub.communityId },
			userIds: viewerIds.filter((userId): userId is string => !!userId),
		});
	}
	return [];
};

type CanUserSeeThreadOptions = {
	userId: string;
	threadId: string;
};

export const canUserSeeThread = async (options: CanUserSeeThreadOptions): Promise<boolean> => {
	const { userId, threadId } = options;
	const [maybeUserId] = await filterUsersWhoCanSeeThread({ threadId, userIds: [userId] });
	return maybeUserId === userId;
};

export const createThread = async () => {
	return Thread.create({});
};
