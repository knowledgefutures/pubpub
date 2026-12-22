import type * as types from 'types';

import { Op } from 'sequelize';

import { FacetsError } from 'facets';
import { fetchFacetsForScope } from 'server/facets';
import {
	Collection,
	CollectionAttribution,
	CollectionPub,
	Community,
	Member,
	Pub,
	PubAttribution,
	PublicPermissions,
	Release,
	ReviewNew,
	Submission,
	SubmissionWorkflow,
} from 'server/models';
import { getInheritedCommunityMember } from 'server/orgMember/queries';
import { assertRequestCanUseCommunity } from 'server/requestLimits';
import { canActAsSuperAdminInCommunity } from 'server/user/queries';
import { withAccessHashes } from 'server/utils/accessHashes';
import { BadRequestError } from 'server/utils/errors';
import { expect } from 'utils/assert';

import { getCollection } from './collectionGet';
import { createLogger } from './communityGet';
import { ensureSerialized, stripFalsyIdsFromQuery } from './util';

const getScopeIdsObject = ({
	pubId,
	collectionId,
	communityId,
}: {
	pubId: string | null;
	collectionId: string | null;
	communityId: string;
}): types.ScopeId => {
	if (pubId) {
		return { pubId, communityId };
	}
	if (collectionId) {
		return { collectionId, communityId };
	}
	return { communityId };
};

const getActiveSubmissionsCount = ({
	activeCollection,
}: {
	activeCollection: types.Collection | null;
}) => {
	if (activeCollection) {
		return Submission.count({
			where: {
				status: 'received',
			},
			include: [
				{
					model: SubmissionWorkflow,
					as: 'submissionWorkflow',
					required: true,
					where: { collectionId: activeCollection.id },
				},
			],
		});
	}
	return 0;
};

const getActiveReviewsCount = ({
	activeCommunity,
	activeCollection,
	activePub,
}: {
	activeCommunity: types.Community;
	activeCollection: types.Collection | null;
	activePub: types.Pub | null;
}) => {
	if (activePub) {
		return ReviewNew.count({ where: { status: 'open', pubId: activePub.id } });
	}
	if (activeCollection) {
		return ReviewNew.count({
			where: { status: 'open' },
			include: [
				{
					model: Pub,
					as: 'pub',
					required: true,
					where: { communityId: activeCommunity.id },
					include: [
						{
							model: CollectionPub,
							as: 'collectionPubs',
							required: true,
							where: { collectionId: activeCollection.id },
						},
					],
				},
			],
		});
	}
	return ReviewNew.count({
		where: { status: 'open' },
		include: [
			{
				model: Pub,
				as: 'pub',
				required: true,
				where: { communityId: activeCommunity.id },
			},
		],
	});
};

const getActiveCounts = async (
	isDashboard: boolean,
	scopeElements: types.ScopeData['elements'],
) => {
	if (isDashboard) {
		const [reviews, submissions] = await Promise.all([
			getActiveReviewsCount(scopeElements),
			getActiveSubmissionsCount(scopeElements),
		]);
		return { reviews, submissions };
	}
	return { reviews: 0, submissions: 0 };
};

const getFacets = async (includeFacets: boolean, scopeElements: types.ScopeData['elements']) => {
	if (includeFacets && scopeElements.activeTarget) {
		const { activeTarget, activeTargetType } = scopeElements;
		// @ts-expect-error I think this is an old type that was not used
		if (activeTargetType === 'organization') {
			throw new FacetsError('No such thing as an organization');
		}
		const facets = await fetchFacetsForScope({
			kind: activeTargetType,
			id: activeTarget.id,
		});
		return { facets };
	}
	return null;
};

const getActiveIds = ({
	activePub,
	activeCollection,
	activeCommunity,
}: {
	activePub: Pub | null;
	activeCollection: Collection | null;
	activeCommunity: Community;
}) => {
	return {
		pubId: activePub && activePub.id,
		collectionId: activeCollection && activeCollection.id,
		communityId: activeCommunity.id,
	};
};

const getScopeElements = async (scopeInputs: {
	communityId?: string | null;
	collectionId?: string | null;
	collectionSlug?: string | null;
	pubId?: string | null;
	pubSlug?: string | null;
}): Promise<types.ScopeData['elements']> => {
	const { communityId, collectionId, collectionSlug, pubId, pubSlug } = scopeInputs;
	const identifiers = [communityId, collectionId, collectionSlug, pubId, pubSlug];
	if (identifiers.some((identifier) => identifier && typeof identifier !== 'string')) {
		throw new BadRequestError(new Error('Ids and slugs must be strings'));
	}
	let activeTarget: Pub | Collection | Community | null = null;
	let activePub: Pub | null = null;
	let activeCollection: Collection | null = null;
	let inactiveCollections: Collection[] = [];
	let activeCommunity: Community | null = null;
	let activeTargetType: 'community' | 'pub' | 'collection' | 'organization' = 'community';
	if (pubSlug || pubId) {
		activeTargetType = 'pub';
	} else if (collectionSlug || collectionId) {
		activeTargetType = 'collection';
	}

	if (!activeCommunity && communityId) {
		activeCommunity = expect(
			await Community.findOne({
				where: { id: communityId },
				attributes: ['id', 'orgId'],
				raw: true,
			}),
		);
	}

	if (activeTargetType === 'pub') {
		activePub = await Pub.findOne({
			where: stripFalsyIdsFromQuery({
				communityId: activeCommunity && activeCommunity.id,
				slug: pubSlug,
				id: pubId,
			}),
			attributes: withAccessHashes(Pub),
			include: [
				{
					model: PubAttribution,
					as: 'attributions',
					attributes: ['userId'],
				},
				{
					model: CollectionPub,
					as: 'collectionPubs',
					attributes: ['id', 'pubId', 'collectionId', 'pubRank'],
					separate: true,
					include: [
						{
							model: Collection,
							as: 'collection',
							attributes: ['kind', 'isPublic'],
						},
					],
				},
				{
					model: Release,
					as: 'releases',
					attributes: ['id', 'historyKey'],
				},
				{
					model: Submission,
					as: 'submission',
					attributes: ['id'],
				},
			],
		});
		activeTarget = activePub;
		if (!activePub) {
			throw new Error('Pub Not Found');
		}
		const collections = await Collection.findAll({
			where: {
				id: {
					[Op.in]: (activePub.collectionPubs || []).map((cp) => cp.collectionId),
				},
			},
			raw: true,
			attributes: withAccessHashes(Collection),
			include: [
				{
					model: CollectionAttribution,
					as: 'attributions',
					attributes: ['userId'],
				},
			],
		});
		inactiveCollections = collections.filter((collection) => {
			const isActive = collection.slug === collectionSlug;
			if (isActive) {
				activeCollection = collection;
			}
			return !isActive;
		});
	}

	if (activeTargetType === 'collection') {
		activeCollection = await getCollection({
			collectionSlug,
			collectionId,
			communityId: activeCommunity?.id,
		});

		activeTarget = activeCollection;
	}

	if (!activeCommunity && activeTarget) {
		activeCommunity = await Community.findOne({
			where: { id: expect(activeTarget.communityId) },
		});
	}

	if (activeTargetType === 'community') {
		activeTarget = activeCommunity;
	}

	const res = ensureSerialized({
		activeTargetType,
		activeTargetName: activeTargetType.charAt(0).toUpperCase() + activeTargetType.slice(1),
		activeTarget,
		activePub,
		activeCollection,
		activeIds: getActiveIds({
			activePub,
			activeCollection,
			activeCommunity: expect(activeCommunity),
		}),
		inactiveCollections,
		activeCommunity: expect(activeCommunity),
	});

	return res;
};

export const buildOrQuery = (scopeElements: types.ScopeData['elements']) => {
	const { activePub, activeCollection, inactiveCollections, activeCommunity } = scopeElements;
	const orQuery = [];
	// @ts-expect-error ts-migrate(2322) FIXME: Type 'any' is not assignable to type 'never'.
	orQuery.push({ communityId: activeCommunity.id });
	if (activePub) {
		// @ts-expect-error ts-migrate(2322) FIXME: Type 'any' is not assignable to type 'never'.
		orQuery.push({ pubId: activePub.id });
	}
	if (activeCollection || inactiveCollections.length) {
		const collectionsList = [...inactiveCollections];
		if (activeCollection) {
			collectionsList.push(activeCollection);
		}
		// @ts-expect-error ts-migrate(2418) FIXME: Type of computed property's value is 'any[]', whic... Remove this comment to see the full error message
		orQuery.push({
			collectionId: {
				[Op.in]: collectionsList.map((cl) => cl.id),
			},
		});
	}
	return orQuery;
};

const getPublicPermissionsData = async (scopeElements: types.ScopeData['elements']) => {
	const orQuery = buildOrQuery(scopeElements);
	return PublicPermissions.findAll({
		where: {
			[Op.or]: orQuery,
		},
	});
};

const getScopeMemberData = async (
	scopeInputs: ScopeInputs,
	scopeElements: types.ScopeData['elements'],
) => {
	const { loginId } = scopeInputs;
	if (!loginId) {
		return [];
	}
	const orQuery = buildOrQuery(scopeElements);
	const [members, inheritedMember] = await Promise.all([
		Member.findAll({
			where: {
				userId: loginId,
				[Op.or]: orQuery,
			},
		}),
		getInheritedCommunityMember(loginId, scopeElements.activeCommunity),
	]);
	const memberData: types.ScopeMember[] = members.map((member) => member.toJSON());
	return inheritedMember ? [...memberData, inheritedMember] : memberData;
};

const getActivePermissions = async (
	scopeInputs: ScopeInputs,
	scopeElements: types.ScopeData['elements'],
	publicPermissionsData: PublicPermissions[],
	scopeMemberData: types.ScopeMember[],
) => {
	const { activePub, activeCollection, inactiveCollections } = scopeElements;
	const isSuperAdmin = await canActAsSuperAdminInCommunity({
		userId: scopeInputs.loginId,
		communityId: scopeElements.activeCommunity.id,
	});
	const permissionLevels = ['view', 'edit', 'manage', 'admin'] as const;
	let defaultPermissionIndex = -1;
	[activePub, activeCollection, ...inactiveCollections]
		.filter((elem): elem is NonNullable<typeof elem> => !!elem)
		.forEach((elem) => {
			if (elem.viewHash && elem.viewHash === scopeInputs.accessHash) {
				defaultPermissionIndex = 0;
			}
			if (elem.editHash && elem.editHash === scopeInputs.accessHash) {
				defaultPermissionIndex = 1;
			}
			if (
				'reviewHash' in elem &&
				elem.reviewHash &&
				elem.reviewHash === scopeInputs.accessHash
			) {
				defaultPermissionIndex = 0;
			}
			if (
				'commentHash' in elem &&
				elem.commentHash &&
				elem.commentHash === scopeInputs.accessHash
			) {
				defaultPermissionIndex = 0;
			}
		});

	if (isSuperAdmin) {
		defaultPermissionIndex = 3;
	}

	const permissionLevelIndex = scopeMemberData.reduce((prev, curr) => {
		const currLevelIndex = permissionLevels.indexOf(curr.permissions);
		return currLevelIndex > prev ? currLevelIndex : prev;
	}, defaultPermissionIndex);

	const memberHasCommunityPermissions = (permissionLevel: types.MemberPermission) => {
		return Boolean(
			permissionLevels.includes(permissionLevel) &&
				scopeMemberData.find(
					(member) => member.communityId && member.permissions === permissionLevel,
				),
		);
	};

	const canAdminCommunity = isSuperAdmin || memberHasCommunityPermissions('admin');
	const canManageCommunity = canAdminCommunity || memberHasCommunityPermissions('manage');
	const canEditCommunity = canManageCommunity || memberHasCommunityPermissions('edit');
	const canViewCommunity = canEditCommunity || memberHasCommunityPermissions('view');

	const booleanOr = <P, V>(precedent: P, value: V) => {
		/* Don't inherit value from null */
		return typeof value === 'boolean' ? value : precedent;
	};

	const initialOptions = {
		isSuperAdmin,
		canCreateReviews: false,
		canCreateDiscussions: true,
		discussionCreationAccess: 'public',
		canViewDraft: false,
		canEditDraft: false,
	};

	type ActivePublicPermissions = types.PickByValueExact<
		types.PublicPermissions,
		boolean | null
	> & {
		isSuperAdmin: boolean;
		discussionCreationAccess: types.DiscussionCreationAccess;
	} extends infer T
		? {
				[P in keyof T]: P extends keyof typeof initialOptions
					? (typeof initialOptions)[P] extends boolean
						? (typeof initialOptions)[P]
						: T[P]
					: T[P];
			}
		: never;

	const activePublicPermissions = publicPermissionsData
		.sort((foo, bar) => {
			/* Sort the optionsData so that the options assocaited with */
			/* the community come first, collections come next, and pub comes last */
			if (foo.communityId && (bar.collectionId || bar.pubId)) {
				return -1;
			}
			if (bar.communityId && (foo.collectionId || foo.pubId)) {
				return 1;
			}
			if (foo.collectionId && bar.pubId) {
				return -1;
			}
			if (bar.collectionId && foo.pubId) {
				return 1;
			}
			return 0;
		})
		.reduce((prev, curr) => {
			const next = { ...prev };
			Object.keys(prev).forEach((key) => {
				if (key === 'discussionCreationAccess') {
					next[key] = curr[key];
					return;
				}
				next[key] = booleanOr(prev[key], curr[key]);
			});

			return next;
		}, initialOptions as ActivePublicPermissions);

	/* If canEditDraft is true, canViewDraft must also be true */
	activePublicPermissions.canViewDraft = Boolean(
		activePublicPermissions.canViewDraft || activePublicPermissions.canEditDraft,
	);

	const canEdit = permissionLevelIndex > 0;
	const canCreateReviews = Boolean(canEdit || activePublicPermissions.canCreateReviews);

	const isContributor =
		activePub?.attributions?.some(
			(attribution) => attribution.userId === scopeInputs.loginId,
		) ||
		activeCollection?.attributions?.some(
			(attribution) => attribution.userId === scopeInputs.loginId,
		);
	const canCreateDiscussions =
		isSuperAdmin ||
		activePublicPermissions.discussionCreationAccess === 'public' ||
		(activePublicPermissions.discussionCreationAccess === 'contributors-members' &&
			(permissionLevelIndex > -1 || isContributor)) ||
		(activePublicPermissions.discussionCreationAccess === 'disabled' &&
			permissionLevelIndex === 3);

	return {
		activePermission: permissionLevelIndex > -1 ? permissionLevels[permissionLevelIndex] : null,
		canView: permissionLevelIndex > -1,
		canEdit,
		canManage: permissionLevelIndex > 1,
		canAdmin: permissionLevelIndex > 2,
		canAdminCommunity,
		canManageCommunity,
		canViewCommunity,
		canEditCommunity,
		...activePublicPermissions,
		canCreateReviews,
		canCreateDiscussions,
	};
};

type ScopeInputs = {
	communityId?: string | null;
	pubId?: string | null;
	pubSlug?: string | null;
	collectionId?: string | null;
	collectionSlug?: string | null;
	accessHash?: string | null;
	loginId?: string | null;
	isDashboard?: boolean | null;
	includeFacets?: boolean | null;
};
/* getScopeData can be called from either a route (e.g. to authenticate */
/* whether a user has access to /pub/example), or it can be called from */
/* an API route to verify a user's permissions. When called from a route */
/* it is likely that collectionSlug and pubSlug will be used. */
/* When called from an API endpoint, it is likely that collectionId and pubId will be used. */
const scopeGet = async (scopeInputs: ScopeInputs): Promise<types.ScopeData> => {
	const { log, end } = createLogger('scopeGet');

	const scopeElements = await log('getScopeElements', getScopeElements(scopeInputs));
	await assertRequestCanUseCommunity(scopeInputs.loginId, scopeElements.activeCommunity.id);

	const [facets, publicPermissionsData, scopeMemberData, activeCounts] = await Promise.all([
		log('getFacets', getFacets(!!scopeInputs.includeFacets, scopeElements)),
		log('getPublicPermissionsData', getPublicPermissionsData(scopeElements)),
		log('getScopeMemberData', getScopeMemberData(scopeInputs, scopeElements)),
		log('getActiveCounts', getActiveCounts(!!scopeInputs.isDashboard, scopeElements)),
	]);

	const activePermissions = await log(
		'activePermissions',
		getActivePermissions(scopeInputs, scopeElements, publicPermissionsData, scopeMemberData),
	);
	end();

	return {
		elements: scopeElements,
		memberData: scopeMemberData,
		activePermissions,
		activeCounts,
		scope: getScopeIdsObject(scopeElements.activeIds),
		...facets,
	};
};

export default scopeGet;
