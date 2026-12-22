import type * as types from 'types';

import type { CollectionPubQueryInput } from './schemas';

import {
	Collection,
	CollectionAttribution,
	CollectionPub,
	includeUserModel,
	Member,
	Pub,
	PubAttribution,
	Release,
} from 'server/models';
import { getCollectionPubsInCollection } from 'server/utils/collectionQueries';
import { getScope } from 'server/utils/queryHelpers';
import { stripAccessHashes } from 'server/utils/queryHelpers/stripAccessHashes';
import { expect } from 'utils/assert';
import { findRank } from 'utils/rank';

export const getPubsInCollection = async ({
	collectionId,
	userId,
	limit,
	offset,
}: Omit<CollectionPubQueryInput, 'communityId'> & { userId?: string | null }) => {
	const collection = collectionId && (await Collection.findByPk(collectionId));
	if (!collection) {
		return [];
	}
	const {
		activePermissions: { canView, canViewCommunity },
	} = await getScope({ collectionId, loginId: userId });
	if (!canView && !collection.isPublic) {
		return [];
	}
	const collectionPubsQuery = CollectionPub.findAll({
		where: { collectionId },
		order: [['rank', 'ASC']],
		include: [
			{
				model: Pub,
				as: 'pub',
				include: [
					{ model: Release, as: 'releases', attributes: ['id'] },
					{
						model: CollectionPub,
						as: 'collectionPubs',
						separate: true,
						include: [
							{
								model: Collection,
								as: 'collection',
								include: [
									{
										model: CollectionAttribution,
										as: 'attributions',
										include: [includeUserModel({ as: 'user' })],
									},
								],
							},
						],
					},
					{
						model: PubAttribution,
						as: 'attributions',
						include: [includeUserModel({ as: 'user' })],
					},
				],
			},
		],
		limit,
		offset,
	});
	const membersQuery = userId ? Member.findAll({ where: { userId } }) : [];
	const [collectionPubs, members] = await Promise.all([collectionPubsQuery, membersQuery]);

	return collectionPubs
		.map((cp) => cp.pub && stripAccessHashes(cp.pub.toJSON()))
		.filter(
			(pub): pub is types.Pub =>
				!!pub &&
				(canView ||
					members.some((m) => m.pubId === pub.id) ||
					expect(pub.releases).length > 0),
		)
		.map((pub) => ({
			...pub,
			collectionPubs: pub.collectionPubs?.filter(
				(cp) =>
					canViewCommunity || cp.collectionId === collectionId || cp.collection?.isPublic,
			),
		}));
};

const getRankInPeers = (requestedRank: string | null, ranks: string[], moveToTop = false) => {
	if (requestedRank) {
		return requestedRank;
	}
	const targetIndex = moveToTop ? 0 : ranks.length;
	return findRank(ranks, targetIndex);
};

export const createCollectionPub = async ({
	collectionId,
	pubId,
	rank = null,
	pubRank = null,
	moveToTop = false,
	isPrimary = false,
	actorId = null,
}: {
	collectionId: string;
	pubId: string;
	rank?: string | null;
	pubRank?: string | null;
	moveToTop?: boolean;
	isPrimary?: boolean;
	actorId?: string | null;
}) => {
	const [pubLevelPeers, collectionLevelPeers] = await Promise.all([
		CollectionPub.findAll({
			where: { pubId },
			include: [{ model: Collection, as: 'collection' }],
		}),
		getCollectionPubsInCollection(collectionId),
	]);
	return CollectionPub.create(
		{
			collectionId,
			pubId,
			rank: getRankInPeers(
				rank,
				collectionLevelPeers.map((cp) => cp.rank),
				moveToTop,
			),
			pubRank: getRankInPeers(
				pubRank,
				pubLevelPeers.map((cp_1) => cp_1.pubRank),
				isPrimary,
			),
		},
		{ actorId },
	);
};

export const updateCollectionPub = (collectionPubId: string, inputValues, updatableFields) => {
	const filteredValues = {};
	Object.keys(inputValues).forEach((key) => {
		if (updatableFields.includes(key)) {
			filteredValues[key] = inputValues[key];
		}
	});

	return CollectionPub.update(filteredValues, {
		where: { id: collectionPubId },
		returning: true,
	}).then(() => {
		return filteredValues;
	});
};

export const destroyCollectionPub = (collectionPubId: string, actorId: string | null = null) => {
	return CollectionPub.destroy({
		where: { id: collectionPubId },
		actorId,
		individualHooks: true,
	});
};
