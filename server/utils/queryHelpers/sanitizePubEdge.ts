import { stripAccessHashes } from './stripAccessHashes';

const isCommunityMember = (memberData, pub) =>
	memberData.some((member) => member.communityId === pub.communityId);

const isCollectionMember = (memberData, pub) =>
	memberData.some((member) =>
		pub.collectionPubs?.some(
			(collectionPub) => member.collectionId === collectionPub.collectionId,
		),
	);

const isPubMember = (memberData, pub) => memberData.some((member) => member.pubId === pub.id);

const canViewPubInEdge = (initialData, pub) => {
	if (!pub || pub.releases?.length > 0) {
		return true;
	}
	const { memberData = [], elements, activePermissions } = initialData.scopeData;
	return (
		!!activePermissions.isSuperAdmin ||
		(pub.communityId === elements?.activeCommunity.id &&
			(isPubMember(memberData, pub) ||
				isCollectionMember(memberData, pub) ||
				isCommunityMember(memberData, pub)))
	);
};

const canViewPubEdge = (initialData, { pub, targetPub }) =>
	canViewPubInEdge(initialData, pub) && canViewPubInEdge(initialData, targetPub);

const stripValuesFromPub = (pub) => {
	if (pub) {
		return { ...stripAccessHashes(pub), collectionPubs: undefined };
	}
	return pub;
};

export const sanitizePubEdge = (initialData, pubEdge) => {
	if (canViewPubEdge(initialData, pubEdge)) {
		return {
			...pubEdge,
			pub: stripValuesFromPub(pubEdge.pub),
			targetPub: stripValuesFromPub(pubEdge.targetPub),
		};
	}
	return null;
};

export const sanitizePubEdges = (initialData, pubEdges) => {
	return pubEdges.map((edge) => sanitizePubEdge(initialData, edge)).filter((x) => x);
};
