import type * as types from 'types';

import { Op } from 'sequelize';

import { CollectionPub, Pub, Release } from 'server/models';

/**
 * Retrieves the next CollectionPub with a released Pub, based on the current rank
 *
 * @param collectionPub - The current CollectionPub
 * @returns The next CollectionPub, or null if there is no next publication.
 */
export const getNextCollectionPub = async (collectionPub: types.CollectionPub | CollectionPub) => {
	const { rank: currentRank, collectionId } = collectionPub;

	const nextCollectionPub = (await CollectionPub.findOne({
		where: {
			rank: {
				[Op.gt]: currentRank,
			},
			collectionId,
		},
		order: [['rank', 'ASC']],
		include: [
			{
				model: Pub,
				as: 'pub',
				attributes: ['id', 'slug', 'title', 'htmlTitle'],
				required: true,
				include: [{ model: Release, as: 'releases', attributes: ['id'], required: true }],
			},
		],
	})) as types.DefinitelyHas<CollectionPub, 'pub'> | null;

	return nextCollectionPub;
};
