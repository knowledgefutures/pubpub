import type { Knex } from 'knex';

import type { InitialData, PubGetOptions, PubsQuery, SanitizedPubData } from 'types';

import { Op, QueryTypes } from 'sequelize';

import { CollectionPub, Pub } from 'server/models';
import { knexInstance, sequelize } from 'server/sequelize';
import { buildPubOptions, sanitizePub } from 'server/utils/queryHelpers';

const defaultColumns = {
	pubId: 'Pubs.id',
	title: knexInstance.raw('lower("Pubs"."title")'),
	creationDate: 'Pubs.createdAt',
	isReleased: knexInstance.raw(
		'array_remove(array_agg("Releases"."id"), null) != Array[]::uuid[]',
	),
	collectionIds: knexInstance.raw('array_agg(distinct "CollectionPubs"."collectionId")'),
	publishDate: knexInstance.raw(
		'coalesce("Pubs"."customPublishedAt", min("Releases"."createdAt"))',
	),
	updatedDate: knexInstance.raw('greatest("Pubs"."updatedAt", max("Drafts"."latestKeyAt"))'),
};

const createColumns = (query: PubsQuery) => {
	const { scopedCollectionId, term, ordering, relatedUserIds: queryRelatedUserIds } = query;
	const collectionRank = scopedCollectionId
		? knexInstance.raw('(array_agg("scopedCollectionPub"."rank"))[1]')
		: knexInstance.raw('(array_agg("CollectionPubs"."rank"))[1]');
	const authorNames =
		term &&
		knexInstance.raw(
			'array_cat(array_agg("attributionUser"."fullName"), array_agg("PubAttributions"."name"))',
		);
	const hasReviews =
		typeof query.hasReviews === 'boolean' &&
		knexInstance.raw('array_remove(array_agg("ReviewNews"."id"), null) != Array[]::uuid[]');
	const submittedDate =
		ordering?.field === 'submittedDate' &&
		knexInstance.raw('(array_agg("Submissions"."submittedAt"))[1]');
	const relatedUserIds =
		!!queryRelatedUserIds &&
		knexInstance.raw(
			'array_cat(array_agg("Members"."userId"), array_agg("PubAttributions"."userId"))',
		);
	return {
		...defaultColumns,
		collectionRank,
		...(authorNames && { authorNames }),
		...(hasReviews && { hasReviews }),
		...(submittedDate && { submittedDate }),
		...(relatedUserIds && { relatedUserIds }),
	};
};

const createInnerWhereClause = (query: PubsQuery) => {
	const { withinPubIds, excludePubIds, communityId } = query;
	return (builder: Knex.QueryBuilder) => {
		builder.where({ 'Pubs.communityId': communityId });
		if (excludePubIds) {
			builder.whereNot({ 'Pubs.id': knexInstance.raw('some(?::uuid[])', [excludePubIds]) });
		}
		if (withinPubIds) {
			builder.where({ 'Pubs.id': knexInstance.raw('some(?::uuid[])', [withinPubIds]) });
		}
	};
};

const createJoins = (query: PubsQuery) => {
	const {
		scopedCollectionId,
		term,
		hasReviews,
		submissionStatuses,
		ordering,
		relatedUserIds,
		relatedMemberUserId,
	} = query;
	return (builder: Knex.QueryBuilder) => {
		if (scopedCollectionId) {
			builder.innerJoin(
				{ scopedCollectionPub: 'CollectionPubs' },
				{
					'scopedCollectionPub.pubId': 'Pubs.id',
					'scopedCollectionPub.collectionId': knexInstance.raw('?', scopedCollectionId),
				},
			);
		}
		builder.leftOuterJoin('CollectionPubs', 'Pubs.id', 'CollectionPubs.pubId');
		builder.leftOuterJoin('Releases', 'Pubs.id', 'Releases.pubId');
		builder.leftOuterJoin('Drafts', 'Pubs.draftId', 'Drafts.id');
		if (typeof hasReviews === 'boolean') {
			builder.leftOuterJoin('ReviewNews', 'Pubs.id', 'ReviewNews.pubId');
		}
		if (submissionStatuses || ordering?.field === 'submittedDate') {
			const joinOnStatuses = submissionStatuses && {
				'Submissions.status': knexInstance.raw('some(?::text[])', [submissionStatuses]),
			};
			builder.innerJoin('Submissions', {
				'Submissions.pubId': 'Pubs.id',
				...joinOnStatuses,
			});
		}
		if (term || relatedUserIds) {
			builder.leftOuterJoin('PubAttributions', 'Pubs.id', 'PubAttributions.pubId');
			builder.leftOuterJoin(
				{ attributionUser: 'Users' },
				'PubAttributions.userId',
				'attributionUser.id',
			);
		}
		if (relatedUserIds) {
			builder.leftOuterJoin('Members', {
				'Members.pubId': 'Pubs.id',
				...(relatedMemberUserId !== undefined && {
					'Members.userId': knexInstance.raw('?::uuid', [relatedMemberUserId]),
				}),
			});
		}
	};
};

const createOuterWhereClause = (query: PubsQuery) => {
	const {
		isReleased,
		hasReviews,
		collectionIds,
		excludeCollectionIds,
		term,
		relatedUserIds,
		visibleToUserId,
	} = query;
	return (builder: Knex.QueryBuilder) => {
		if (typeof isReleased === 'boolean') {
			builder.where({ isReleased });
		}
		if (typeof hasReviews === 'boolean') {
			builder.where({ hasReviews });
		}
		if (collectionIds) {
			builder.whereRaw('?::uuid[] && "collectionIds"', [collectionIds]);
		}
		if (excludeCollectionIds) {
			builder.whereRaw('NOT(?::uuid[] && "collectionIds")', [excludeCollectionIds]);
		}
		if (relatedUserIds) {
			builder.whereRaw('?::uuid[] && "relatedUserIds"', [relatedUserIds]);
		}
		if (visibleToUserId !== undefined) {
			builder.whereRaw(
				`("isReleased" OR EXISTS (
					SELECT FROM "Members"
					WHERE "Members"."userId" = ?::uuid
					AND (
						"Members"."pubId" = "inner"."pubId"
						OR "Members"."collectionId" = ANY("inner"."collectionIds")
					)
				))`,
				[visibleToUserId],
			);
		}
		if (term) {
			builder.whereRaw(
				'("title" ilike ? OR EXISTS (SELECT FROM unnest("authorNames") name WHERE name ilike ?))',
				[`%${term}%`, `%${term}%`],
			);
		}
	};
};

const createOrderLimitOffset = (query: PubsQuery) => {
	const { offset, limit, ordering } = query;
	return (builder: Knex.QueryBuilder) => {
		if (ordering) {
			const { field, direction } = ordering;
			const rawQueryString = [
				'??',
				field === 'title' && `collate "C"`,
				direction.toLowerCase() === 'asc' ? 'asc' : 'desc',
				'nulls last',
			]
				.filter((x) => x)
				.join(' ');
			builder.orderByRaw(rawQueryString, [field]);
		}
		if (typeof limit === 'number') {
			builder.limit(limit);
		}
		if (typeof offset === 'number') {
			builder.offset(offset);
		}
	};
};

const getPubIdsQuery = (query: PubsQuery) => {
	const columns = createColumns(query);
	const joins = createJoins(query);
	const orderLimitOffset = createOrderLimitOffset(query);
	const innerWhereClause = createInnerWhereClause(query);
	const outerWhereClause = createOuterWhereClause(query);
	return knexInstance
		.select('pubId')
		.from(function (this: Knex.QueryBuilder) {
			const outer = this.from(function (this: Knex.QueryBuilder) {
				this.columns(columns)
					.select()
					.from('Pubs')
					.where(innerWhereClause)
					.modify(joins)
					.groupBy('Pubs.id')
					.as('inner');
			});
			outerWhereClause(outer);
			orderLimitOffset(outer);
			outer.as('outer');
		})
		.toSQL()
		.toNative();
};

const sortPubsByListOfIds = (pubs: Pub[], pubIds: string[]) => {
	return pubs.concat().sort((a, b) => pubIds.indexOf(a.id) - pubIds.indexOf(b.id));
};

export const queryPubIds = async (query: PubsQuery): Promise<string[]> => {
	const { limit, collectionIds, withinPubIds } = query;
	const mustBeEmpty =
		(collectionIds && !collectionIds.length) ||
		(withinPubIds && !withinPubIds.length) ||
		(typeof limit === 'number' && limit <= 0);
	if (mustBeEmpty) {
		return [];
	}
	const { sql, bindings } = getPubIdsQuery(query);

	const results = await sequelize.query(sql, {
		type: QueryTypes.SELECT,
		bind: bindings as unknown[],
	});
	// TODO: remove any
	return results.map((r: any) => r.pubId);
};

const getCommunityPermissions = ({ activePermissions }: InitialData['scopeData']) => ({
	...activePermissions,
	canView: activePermissions.canViewCommunity,
	canEdit: activePermissions.canEditCommunity,
	canManage: activePermissions.canManageCommunity,
	canAdmin: activePermissions.canAdminCommunity,
	canViewDraft: false,
	canEditDraft: false,
});

const isWithinScope = ({ elements }: InitialData['scopeData'], collectionId?: string | null) =>
	!elements.activePub &&
	(!elements.activeCollection || elements.activeCollection.id === collectionId);

/** Whether the visitor has access to every pub in the community, or in one collection */
export const canViewAllMembers = ({ scopeData }: InitialData, collectionId?: string | null) => {
	const { canView, canViewCommunity } = scopeData.activePermissions;
	return canViewCommunity || (canView && isWithinScope(scopeData, collectionId));
};

/** Whether the visitor can see every pub in the community, or in one collection */
export const canViewAllPubs = (initialData: InitialData, collectionId?: string | null) => {
	const { scopeData } = initialData;
	return (
		canViewAllMembers(initialData, collectionId) ||
		(scopeData.activePermissions.canViewDraft && isWithinScope(scopeData, collectionId))
	);
};

/** Rights on the active pub or collection don't extend to pubs outside it */
export const getInitialDataForPubs = async (initialData: InitialData, pubIds: string[]) => {
	const { scopeData } = initialData;
	const { activePub, activeCollection } = scopeData.elements;
	if (!activePub && !activeCollection) {
		return () => initialData;
	}
	const pubIdsInScope = activePub
		? [activePub.id]
		: (
				await CollectionPub.findAll({
					where: { collectionId: activeCollection!.id, pubId: { [Op.in]: pubIds } },
					attributes: ['pubId'],
				})
			).map((collectionPub) => collectionPub.pubId);
	const outOfScopeData = {
		...initialData,
		scopeData: { ...scopeData, activePermissions: getCommunityPermissions(scopeData) },
	};
	return (pubId: string) => (pubIdsInScope.includes(pubId) ? initialData : outOfScopeData);
};

export const getPubsById = (pubIds: string[], options: PubGetOptions = {}) => {
	const pubsPromise = Pub.findAll({
		where: { id: { [Op.in]: pubIds } },
		...buildPubOptions({
			...options,
			getMembers: true,
			getDraft: true,
			getAccessHashes: true,
		}),
	}).then((unsortedPubs) => sortPubsByListOfIds(unsortedPubs, pubIds));
	return {
		unsanitized: () => pubsPromise,
		sanitize: async (initialData: InitialData) => {
			const [pubs, getInitialDataForPub] = await Promise.all([
				pubsPromise,
				getInitialDataForPubs(initialData, pubIds),
			]);
			return pubs
				.map((pub) =>
					sanitizePub(
						pub.toJSON(),
						getInitialDataForPub(pub.id),
						pub.releases && pub.releases.length > 0 ? pub.releases.length : null,
					),
				)
				.filter((pub): pub is SanitizedPubData => !!pub);
		},
	};
};

export const getManyPubs = async ({
	query,
	options = {},
}: {
	query: PubsQuery;
	options?: PubGetOptions;
}) => {
	const pubIds = await queryPubIds(query);
	return getPubsById(pubIds, options);
};
