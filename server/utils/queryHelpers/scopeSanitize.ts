import type * as types from 'types';

import { stripAccessHashes } from './stripAccessHashes';

/* Leaves out pubs and collections in the current scope that the visitor can't see */
export default (
	scopeData: types.ScopeData,
	communityData: { collections: { id: string }[] },
): types.ScopeData => {
	const { elements, activePermissions } = scopeData;
	const { activePub, activeCollection, activeTargetType, activeCommunity, activeIds } = elements;
	const { canView, canViewDraft } = activePermissions;

	const canViewCollection = (collection: { id: string }) =>
		canView || communityData.collections.some((visible) => visible.id === collection.id);
	const canViewPub = (pub: { releases?: unknown[] }) =>
		canView || canViewDraft || !!pub.releases?.length;

	const isTargetHidden =
		(activeTargetType === 'pub' && !!activePub && !canViewPub(activePub)) ||
		(activeTargetType === 'collection' &&
			!!activeCollection &&
			!canViewCollection(activeCollection));

	if (isTargetHidden) {
		return {
			...scopeData,
			scope: { communityId: activeCommunity.id },
			activePermissions: { ...activePermissions, canViewDraft: false, canEditDraft: false },
			facets: undefined,
			elements: {
				...stripAccessHashes(elements),
				activeTarget: null,
				activePub: null,
				activeCollection: null,
				inactiveCollections: [],
				activeIds: { ...activeIds, pubId: null, collectionId: null },
			},
		};
	}

	const visibleCollection =
		activeCollection && canViewCollection(activeCollection) ? activeCollection : null;

	return {
		...scopeData,
		elements: {
			...stripAccessHashes(elements),
			activeCollection: stripAccessHashes(visibleCollection),
			inactiveCollections: stripAccessHashes(
				elements.inactiveCollections.filter(canViewCollection),
			),
			activeIds: { ...activeIds, collectionId: visibleCollection?.id ?? null },
		},
	};
};
