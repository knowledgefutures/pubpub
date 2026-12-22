import type * as types from 'types';
import type { MemberPermission } from 'types';

import { Op } from 'sequelize';

import { CollectionPub, Member } from 'server/models';
import { getInheritedCommunityMember } from 'server/orgMember/queries';
import { ForbiddenError } from 'server/utils/errors';
import { getMemberDataById } from 'server/utils/queryHelpers';
import { expect } from 'utils/assert';

const assertExactlyOneScopeInTarget = ({ pubId, communityId, collectionId }: any) => {
	if ([pubId, communityId, collectionId].filter((x) => x).length !== 1) {
		throw new Error('Cannot create member with ambiguous scope.');
	}
};

export type CreateMemberOptions = {
	target: {
		userId: string;
		communityId?: string;
		collectionId?: string;
		pubId?: string;
	};
	value: { permissions: MemberPermission };
	actorId?: string | null;
};

export const createMember = async ({
	target: { pubId, collectionId, communityId, userId },
	value: { permissions },
	actorId = null,
}: CreateMemberOptions) => {
	assertExactlyOneScopeInTarget({
		pubId,
		communityId,
		collectionId,
	});
	const { id: memberId } = await Member.create(
		{
			userId,
			permissions,
			communityId,
			collectionId,
			pubId,
		},
		{ returning: ['id'], actorId },
	);
	return expect(await getMemberDataById(memberId));
};

export type UpdateMemberOptions = {
	memberId: string;
	actorId: string | null;
	value: Partial<{
		permissions: MemberPermission;
		subscribedToActivityDigest: boolean;
	}>;
};

export const updateMember = async (options: UpdateMemberOptions) => {
	const {
		memberId,
		actorId,
		value: { permissions, subscribedToActivityDigest },
	} = options;
	const existingMember = expect(await Member.findOne({ where: { id: memberId } }));
	const isNewSubscription =
		subscribedToActivityDigest && !existingMember.subscribedToActivityDigest;
	if (isNewSubscription && existingMember.userId !== actorId) {
		throw new ForbiddenError();
	}
	await existingMember.update({ permissions, subscribedToActivityDigest }, { actorId });
	return existingMember;
};

export const destroyMember = ({ memberId, actorId = null }) => {
	return Member.destroy({ where: { id: memberId }, actorId, individualHooks: true });
};

export const getMembersForScope = async (scope: types.ScopeId) => {
	if ('pubId' in scope && scope.pubId) {
		const collectionPubs = await CollectionPub.findAll({
			where: { pubId: scope.pubId },
			attributes: ['collectionId'],
		});
		return Member.findAll({
			where: {
				[Op.or]: [
					{ communityId: scope.communityId },
					{ collectionId: { [Op.in]: collectionPubs.map((cp) => cp.collectionId) } },
					{ pubId: scope.pubId },
				],
			},
		});
	}
	if ('collectionId' in scope && scope.collectionId) {
		return Member.findAll({
			where: {
				[Op.or]: [{ communityId: scope.communityId }, { collectionId: scope.collectionId }],
			},
		});
	}
	return Member.findAll({ where: { communityId: scope.communityId } });
};

type IsUserMemberOfScopeOptions = {
	userId: null | string;
	scope: types.ScopeId;
};

export const isUserMemberOfScope = async (options: IsUserMemberOfScopeOptions) => {
	const { userId, scope } = options;
	if (!userId) {
		return false;
	}
	const membersOfScope = await getMembersForScope(scope);
	if (membersOfScope.some((member) => member.userId === userId)) {
		return true;
	}
	return !!(await getInheritedCommunityMember(userId, { id: scope.communityId }));
};
