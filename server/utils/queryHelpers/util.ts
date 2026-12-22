import type { IncludeOptions } from 'sequelize';

import {
	Commenter,
	CommunityBan,
	includeUserModel,
	SpamTag,
	Thread,
	ThreadComment,
	ThreadEvent,
	Visibility,
} from 'server/models';

export const stripFalsyIdsFromQuery = (whereQueryObject) => {
	return Object.fromEntries(Object.entries(whereQueryObject).filter((entry) => entry[1]));
};

export const ensureSerialized = (item: any) => {
	if (Array.isArray(item)) {
		return item.map(ensureSerialized) as any;
	}
	if (item && typeof item === 'object') {
		if ('toJSON' in item && typeof item.toJSON === 'function') {
			return item.toJSON();
		}
		const res = {};

		Object.keys(item).forEach((key) => {
			res[key] = ensureSerialized(item[key]);
		});
		return res as any;
	}
	return item;
};

export const sanitizeOnVisibility = <
	T extends { visibility: { access: string | null; users?: { id: string }[] } },
>(
	objectsWithVisibility: T[],
	activePermissions: any,
	loginId: string | null,
) => {
	const { canView, canAdmin } = activePermissions;
	return objectsWithVisibility.filter((item) => {
		if (item.visibility.access === 'public') {
			return true;
		}
		if (item.visibility.access === 'members') {
			return canView;
		}
		if (item.visibility.access === 'private') {
			return (
				canAdmin ||
				item.visibility.users?.find((user) => {
					return user.id === loginId;
				})
			);
		}
		return false;
	});
};

const authorWithModeration = (communityId?: string) => ({
	...includeUserModel({ as: 'author' }),
	include: [
		{ model: SpamTag, as: 'spamTag' },
		...(communityId
			? [
					{
						model: CommunityBan,
						as: 'communityBans',
						where: { communityId, status: 'active' },
						duplicating: false,
						required: false,
					} as IncludeOptions,
				]
			: []),
	],
});

export const authorIncludes = (communityId?: string) => [authorWithModeration(communityId)];
export const threadIncludes = (communityId?: string) => [
	{
		model: Thread,
		as: 'thread',
		include: [
			{
				model: ThreadComment,
				as: 'comments',
				include: [authorWithModeration(communityId), { model: Commenter, as: 'commenter' }],
			},
			{
				model: ThreadEvent,
				as: 'events',
				include: [includeUserModel({ as: 'user' })],
			},
		],
	},
];

export const baseVisibility = [
	{
		model: Visibility,
		as: 'visibility',
		include: [includeUserModel({ as: 'users' })],
	},
];

/* Visitors only see their own membership */
export const filterVisibleMembers = (members, canView, loginId) =>
	canView ? members : members?.filter((member) => member.userId === loginId);
