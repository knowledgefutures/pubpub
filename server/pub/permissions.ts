import type { CanCreatePub } from 'types';

import { isUserBannedInCommunity } from 'server/communityBan/queries';
import { Community, Pub, Release } from 'server/models';
import { canSessionUseCommunity, getViewerInCommunity } from 'server/requestLimits';
import { getScope } from 'server/utils/queryHelpers';
import { expect } from 'utils/assert';

import { getValidCollectionIdsFromCreatePubToken } from './tokens';

export const managerUpdatableFields = [
	'avatar',
	'customPublishedAt',
	'description',
	'htmlDescription',
	'downloads',
	'labels',
	'slug',
	'title',
	'htmlTitle',
] as const;

const adminUpdatableFields = ['doi'] as const;

export const canCreatePub = async ({
	userId,
	communityId,
	collectionId,
	createPubToken,
}: CanCreatePub) => {
	if (userId) {
		if (createPubToken) {
			const collectionIds = getValidCollectionIdsFromCreatePubToken(createPubToken, {
				userId,
				communityId,
			});
			if (collectionIds && (await canSessionUseCommunity(userId, communityId))) {
				return { create: true, collectionIds };
			}
			return { create: false };
		}

		const [scopeData, communityData, isBanned] = await Promise.all([
			getScope({ communityId, collectionId, loginId: userId }),
			Community.findOne({ where: { id: communityId }, attributes: ['hideCreatePubButton'] }),
			isUserBannedInCommunity(userId, communityId),
		]);

		const {
			activePermissions: { canManage },
		} = scopeData;
		const { hideCreatePubButton } = expect(communityData);

		return {
			create: !isBanned && (canManage || !hideCreatePubButton),
			collectionIds: [collectionId],
		};
	}
	return { create: false };
};

/** Released pubs are visible to everyone, others only to people with access to the draft */
export const canViewPub = async ({
	userId,
	pubId,
	accessHash,
}: {
	userId?: string | null;
	pubId: string;
	accessHash?: string | null;
}) => {
	const pub = await Pub.findOne({
		where: { id: pubId },
		attributes: ['id', 'communityId'],
		include: [{ model: Release, as: 'releases', attributes: ['id'] }],
	});
	if (!pub) {
		return false;
	}
	if (pub.releases?.length) {
		return true;
	}
	const {
		activePermissions: { canView, canViewDraft },
	} = await getScope({
		pubId,
		loginId: await getViewerInCommunity(userId, pub.communityId),
		accessHash,
	});
	return canView || canViewDraft;
};

export const getUpdatablePubFields = async ({
	userId,
	pubId,
}: {
	userId?: string | null;
	pubId: string;
}) => {
	const {
		activePermissions: { canManage, canAdmin },
	} = await getScope({ pubId, loginId: userId });

	if (canManage) {
		if (canAdmin) {
			return [...managerUpdatableFields, ...adminUpdatableFields] as Readonly<
				[...typeof managerUpdatableFields, ...typeof adminUpdatableFields]
			>;
		}
		return managerUpdatableFields;
	}

	return null;
};

export type PubUpdateableFields = Awaited<ReturnType<typeof getUpdatablePubFields>>;

export const canDestroyPub = async ({
	userId,
	pubId,
}: {
	userId?: string | null;
	pubId: string;
}) => {
	const {
		activePermissions: { canManage },
	} = await getScope({ pubId, loginId: userId });
	return canManage;
};

export const canDepositPub = async ({ userId, pubId }: { userId: string; pubId: string }) => {
	const {
		activePermissions: { canManage },
	} = await getScope({ pubId, loginId: userId });
	return canManage;
};
