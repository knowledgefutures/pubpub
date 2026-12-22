import type { DefinitelyHas, Discussion, SanitizedPubData } from 'types';

import ensureUserForAttribution from 'utils/ensureUserForAttribution';

import sanitizeDiscussions from './discussionsSanitize';
import sanitizeReviews from './reviewsSanitize';
import { sanitizePubEdges } from './sanitizePubEdge';
import { stripAccessHashes } from './stripAccessHashes';
import { filterVisibleMembers } from './util';

const sanitizeHashes = (pubData, activePermissions) => {
	const { editHash, viewHash, commentHash, reviewHash } = pubData;
	const { canView, canEdit } = activePermissions;
	return {
		viewHash: canView ? viewHash : null,
		editHash: canEdit ? editHash : null,
		commentHash: canView ? commentHash : null,
		reviewHash: canView ? reviewHash : null,
	};
};

const sanitizeSubmission = (submission) =>
	submission?.submissionWorkflow
		? {
				...submission,
				submissionWorkflow: {
					...submission.submissionWorkflow,
					targetEmailAddresses: undefined,
				},
			}
		: submission;

const filterDiscussionsByDraftOrRelease = (discussions: Discussion[], isRelease: boolean) => {
	const shownVisibilityAccess = isRelease ? 'public' : 'members';
	return discussions.filter(
		(discussion): discussion is DefinitelyHas<Discussion, 'visibility'> =>
			discussion.visibility?.access === shownVisibilityAccess,
	);
};

const getFilteredExports = (pubData, isRelease) => {
	const { exports, releases } = pubData;
	if (!isRelease || !exports) {
		return exports;
	}
	const releaseHistoryKeys = new Set(releases.map((release) => release.historyKey));
	return exports.filter((exp) => releaseHistoryKeys.has(exp.historyKey));
};

export default (
	pubData,
	initialData,
	releaseNumber: number | null = null,
): null | SanitizedPubData => {
	const { loginData, scopeData } = initialData;
	const { activePermissions } = scopeData;
	const { canView, canViewDraft } = activePermissions;
	const hasPubMemberAccess = pubData.members.some((member) => {
		return member.userId === initialData.loginData.id;
	});
	const visibleCollectionIds = initialData.communityData.collections.map((cl) => cl.id);
	const filteredCollectionPubs = (pubData.collectionPubs || [])
		.filter((item) => visibleCollectionIds.includes(item.collectionId))
		.map((item) =>
			item.collection?.members
				? {
						...item,
						collection: {
							...item.collection,
							members: filterVisibleMembers(
								item.collection.members,
								canView,
								loginData.id,
							),
						},
					}
				: item,
		);
	const hasCollectionMemberAccess = filteredCollectionPubs.reduce((prev, currCp) => {
		const currCollection = initialData.communityData.collections.find((cl) => {
			return currCp.collectionId === cl.id;
		});
		const hasCurrCollectionMemberAccess = currCollection.members.some((member) => {
			return member.userId === initialData.loginData.id;
		});
		return prev || hasCurrCollectionMemberAccess;
	}, false);
	/* If there are no releases and the user does not have view access, */
	/* we then must check if they have pub-level access or */
	/* community-level access, otherwise we return null. */
	if (
		!pubData.releases.length &&
		!canView &&
		!canViewDraft &&
		!hasPubMemberAccess &&
		!hasCollectionMemberAccess
	) {
		return null;
	}

	const isRelease = typeof releaseNumber === 'number' && releaseNumber > 0;
	if (isRelease) {
		if (typeof releaseNumber === 'number' && releaseNumber > pubData.releases.length) {
			return null;
		}
	}
	// TODO(ian): completely unsure why we can't just the `order` parameter within the `include`
	// object for the query made above, but it doesn't seem to work.
	const sortedReleases = pubData.releases
		.concat()
		.sort((a, b) => (new Date(a.createdAt) > new Date(b.createdAt) ? 1 : -1));

	const discussions =
		pubData.discussions &&
		sanitizeDiscussions(
			filterDiscussionsByDraftOrRelease(pubData.discussions, isRelease),
			activePermissions,
			loginData.id,
		);
	const reviews =
		pubData.reviews && sanitizeReviews(pubData.reviews, activePermissions, loginData.id);

	const sanitizeEdges = (edges) => edges && sanitizePubEdges(initialData, edges);
	const isMember = canView || hasPubMemberAccess || hasCollectionMemberAccess;

	return {
		...pubData,
		...sanitizeHashes(pubData, activePermissions),
		attributions: pubData.attributions.map(ensureUserForAttribution),
		draft: isRelease ? null : pubData.draft,
		submission: isRelease ? null : sanitizeSubmission(pubData.submission),
		members: isMember ? pubData.members : [],
		discussions,
		inboundEdges: sanitizeEdges(pubData.inboundEdges),
		outboundEdges: sanitizeEdges(pubData.outboundEdges),
		reviews,
		exports: getFilteredExports(pubData, isRelease),
		collectionPubs: stripAccessHashes(filteredCollectionPubs),
		isRelease,
		releases: sortedReleases,
		releaseNumber,
	};
};
