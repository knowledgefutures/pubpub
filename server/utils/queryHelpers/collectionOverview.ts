import type { InitialData } from 'types';

import { Collection, CollectionPub, ScopeSummary } from 'server/models';
import { canViewAllPubs, getManyPubs, queryPubIds } from 'server/pub/queryMany';
import { expect } from 'utils/assert';

import { stripAccessHashes } from './stripAccessHashes';

type Options = {
	loadPubs?: number;
};

const getCollection = async (collectionId: string) => {
	const collection = expect(
		await Collection.findOne({
			where: { id: collectionId },
			include: [{ model: ScopeSummary, as: 'scopeSummary' }],
		}),
	);
	return stripAccessHashes(collection.toJSON());
};

const getCollectionPubs = async (initialData: InitialData, collectionId: string) => {
	const collectionPubs = (await CollectionPub.findAll({ where: { collectionId } })).map((cp) =>
		cp.toJSON(),
	);
	if (canViewAllPubs(initialData, collectionId)) {
		return collectionPubs;
	}
	const visiblePubIds = await queryPubIds({
		communityId: initialData.communityData.id,
		scopedCollectionId: collectionId,
		visibleToUserId: initialData.loginData.id,
	});
	return collectionPubs.filter((cp) => visiblePubIds.includes(cp.pubId));
};

const getPubs = async (initialData: InitialData, collectionId: string, limit: number) => {
	const { communityData } = initialData;
	const result = await getManyPubs({
		query: {
			limit,
			communityId: communityData.id,
			scopedCollectionId: collectionId,
			ordering: { field: 'collectionRank', direction: 'ASC' },
		},
		options: {
			getCollections: {
				collection: {},
			},
		},
	});
	return result.sanitize(initialData);
};

export const getCollectionOverview = async (initialData: InitialData, options: Options = {}) => {
	const { loadPubs = 200 } = options;
	const { activeCollection } = initialData.scopeData.elements;
	const collectionId = activeCollection!.id;

	const [collection, collectionPubs, pubs] = await Promise.all([
		getCollection(collectionId),
		getCollectionPubs(initialData, collectionId),
		getPubs(initialData, collectionId, loadPubs),
	]);

	return {
		collection,
		pubs,
		collectionPubs,
		includesAllPubs: pubs.length < loadPubs,
	};
};
