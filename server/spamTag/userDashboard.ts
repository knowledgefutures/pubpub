import type * as types from 'types';

import { literal, Op } from 'sequelize';

import {
	Community,
	CommunityBan,
	Discussion,
	Member,
	Pub,
	PubAttribution,
	SpamTag,
	Thread,
	ThreadComment,
	User,
} from 'server/models';

const orderableFields = {
	'user-created-at': ['createdAt'],
	'spam-status-updated-at': [{ model: SpamTag, as: 'spamTag' }, 'statusUpdatedAt'],
	'spam-score': [{ model: SpamTag, as: 'spamTag' }, 'spamScore'],
} as const;

// pub activity kinds tracked by the ActivityItems table
const pubActivityKinds = `'pub-created','pub-updated','pub-removed','pub-release-created','pub-discussion-comment-added','pub-edge-created','pub-edge-removed','pub-review-created','pub-review-comment-added','pub-review-updated'`;

const lastActivitySubquery = `COALESCE((
	SELECT MAX("timestamp") FROM "ActivityItems"
	WHERE "ActivityItems"."actorId" = "User"."id"
	AND "ActivityItems"."kind" IN (${pubActivityKinds})
), '1970-01-01'::timestamp)`;

const activityCountSubquery = `(
	SELECT COUNT(*) FROM "ActivityItems"
	WHERE "ActivityItems"."actorId" = "User"."id"
	AND "ActivityItems"."kind" IN (${pubActivityKinds})
)`;

const spamFieldFilterKeys = new Set<types.SpamFieldsFilterKey>([
	'honeypotTriggers',
	'suspiciousFiles',
	'suspiciousComments',
	'manuallyMarkedBy',
	'automatedScan',
]);

const getValidSpamFieldFilterKeys = (
	keys: types.SpamFieldsFilterKey[] | undefined,
): types.SpamFieldsFilterKey[] => {
	if (!keys?.length) {
		return [];
	}

	return keys.filter((key): key is types.SpamFieldsFilterKey => spamFieldFilterKeys.has(key));
};

const buildSpamFieldsJsonPresenceCondition = (keys: types.SpamFieldsFilterKey[]) => {
	return keys
		.map((key) => {
			const escaped = User.sequelize!.escape(key);
			return `(
				"fields"->>${escaped} IS NOT NULL
				AND jsonb_typeof("fields"->${escaped}) = 'array'
				AND jsonb_array_length("fields"->${escaped}) > 0
			)`;
		})
		.join(' OR ');
};

const getUserWhereQuery = (options: {
	searchTerm?: string | null;
	spamTagPresence?: types.SpamUserQuery['spamTagPresence'];
	communitySubdomain?: string;
	createdAfter?: string;
	createdBefore?: string;
	activeAfter?: string;
	activeBefore?: string;
	minActivities?: number;
	maxActivities?: number;
	hasCommunityBan?: boolean;
	spamFieldsFilter?: types.SpamFieldsFilter;
}) => {
	const conditions: any[] = [];

	if (options.searchTerm) {
		const normalizedQuery = `%${options.searchTerm.trim()}%`;
		conditions.push({
			[Op.or]: [
				{ fullName: { [Op.iLike]: normalizedQuery } },
				{ email: { [Op.iLike]: normalizedQuery } },
				{ slug: { [Op.iLike]: normalizedQuery } },
			],
		});
	}

	if (options.spamTagPresence === 'absent') {
		conditions.push({ spamTagId: { [Op.is]: null } });
	}

	if (options.communitySubdomain) {
		const escaped = User.sequelize!.escape(`%${options.communitySubdomain.trim()}%`);
		conditions.push({
			id: {
				[Op.in]: literal(`(
					SELECT "userId" FROM "Members"
					INNER JOIN "Communities" ON "Communities"."id" = "Members"."communityId"
					WHERE "Communities"."subdomain" ILIKE ${escaped}
					UNION
					SELECT "userId" FROM "Discussions"
					INNER JOIN "Pubs" ON "Pubs"."id" = "Discussions"."pubId"
					INNER JOIN "Communities" ON "Communities"."id" = "Pubs"."communityId"
					WHERE "Communities"."subdomain" ILIKE ${escaped}
				)`),
			},
		});
	}

	if (options.createdAfter) {
		conditions.push({ createdAt: { [Op.gte]: new Date(options.createdAfter) } });
	}
	if (options.createdBefore) {
		conditions.push({ createdAt: { [Op.lte]: new Date(options.createdBefore) } });
	}
	if (options.activeAfter) {
		const escaped = User.sequelize!.escape(options.activeAfter);
		conditions.push(literal(`(${lastActivitySubquery}) >= ${escaped}::timestamp`));
	}
	if (options.activeBefore) {
		const escaped = User.sequelize!.escape(options.activeBefore);
		conditions.push(literal(`(${lastActivitySubquery}) <= ${escaped}::timestamp`));
	}
	if (options.minActivities != null) {
		conditions.push(literal(`${activityCountSubquery} >= ${Number(options.minActivities)}`));
	}
	if (options.maxActivities != null) {
		conditions.push(literal(`${activityCountSubquery} <= ${Number(options.maxActivities)}`));
	}

	if (options.hasCommunityBan) {
		conditions.push({
			id: {
				[Op.in]: literal(`(
					SELECT DISTINCT "userId" FROM "CommunityBans"
					WHERE "status" = 'active'
				)`),
			},
		});
	}

	const includeFields = getValidSpamFieldFilterKeys(options.spamFieldsFilter?.include);
	if (includeFields.length > 0) {
		const includeCondition = buildSpamFieldsJsonPresenceCondition(includeFields);
		conditions.push({
			spamTagId: {
				[Op.in]: literal(`(
					SELECT "id" FROM "SpamTags" WHERE ${includeCondition}
				)`),
			},
		});
	}

	const excludeFields = getValidSpamFieldFilterKeys(options.spamFieldsFilter?.exclude);
	if (excludeFields.length > 0) {
		const excludeCondition = buildSpamFieldsJsonPresenceCondition(excludeFields);
		conditions.push(
			literal(`(
				"User"."spamTagId" IS NULL
				OR "User"."spamTagId" NOT IN (
					SELECT "id" FROM "SpamTags" WHERE ${excludeCondition}
				)
			)`),
		);
	}

	if (conditions.length === 0) return {};
	if (conditions.length === 1) return { where: conditions[0] };
	return { where: { [Op.and]: conditions } };
};

const getSpamTagStatusWhereQuery = (status: undefined | types.SpamStatus[] | null) => {
	if (status && status.length > 0) {
		return { where: { status: { [Op.in]: status } } };
	}
	return {};
};

const getQueryOrdering = (ordering: types.SpamUserQueryOrdering): [any, string][] => {
	const { field } = ordering;
	const direction = ordering.direction === 'ASC' ? 'ASC' : 'DESC';
	if (field === 'discussion-count') {
		return [
			[
				literal(
					'(SELECT COUNT(*) FROM "Discussions" WHERE "Discussions"."userId" = "User"."id")',
				),
				direction,
			],
		];
	}
	if (field === 'last-activity') {
		return [[literal(`(${lastActivitySubquery})`), direction]];
	}
	if (field === 'activity-count') {
		return [[literal(activityCountSubquery), direction]];
	}
	const orderableField =
		orderableFields[field as keyof typeof orderableFields] ??
		orderableFields['user-created-at'];
	return [[...orderableField, direction]] as any;
};

export type UserSpamManagementRow =
	| types.DefinitelyHas<User, 'spamTag'>
	| (types.User & { spamTag: null });

type SerializedSpamUserRow = Record<string, unknown> & {
	id: string;
	affiliation?: types.SpamUserAffiliation;
	communityBans?: types.SpamUserCommunityBan[];
};

export const queryUsersForSpamManagement = async (
	query: types.SpamUserQuery,
): Promise<SerializedSpamUserRow[]> => {
	const {
		limit,
		offset,
		ordering,
		status,
		searchTerm,
		includeAffiliation,
		spamTagPresence,
		communitySubdomain,
		createdAfter,
		createdBefore,
		activeAfter,
		activeBefore,
		minActivities,
		maxActivities,
		hasCommunityBan,
		spamFieldsFilter,
	} = query;
	const hasStatusFilter = status && status.length > 0;
	const spamTagRequired = spamTagPresence === 'present' || !!hasStatusFilter;
	const include = [
		{
			model: SpamTag,
			as: 'spamTag',
			required: spamTagRequired,
			...getSpamTagStatusWhereQuery(status),
		},
	];
	const rows = (await User.findAll({
		...getUserWhereQuery({
			searchTerm,
			spamTagPresence,
			communitySubdomain,
			createdAfter,
			createdBefore,
			activeAfter,
			activeBefore,
			minActivities,
			maxActivities,
			hasCommunityBan,
			spamFieldsFilter,
		}),
		attributes: ['id', 'fullName', 'email', 'slug', 'createdAt'],
		limit,
		offset,
		order: getQueryOrdering(ordering),
		include,
	})) as UserSpamManagementRow[];

	const plain = rows.map((r) => {
		const row = r as any;
		return (row.toJSON ? row.toJSON() : row) as Record<string, unknown>;
	});
	if (includeAffiliation && plain.length > 0) {
		const userIds = plain.map((r) => r.id as string);
		const [affiliationMap, bansMap] = await Promise.all([
			getAffiliationForUserIds(userIds),
			getCommunityBansForUserIds(userIds),
		]);
		return plain.map((r) => ({
			...r,
			affiliation: affiliationMap.get(r.id as string),
			communityBans: bansMap.get(r.id as string) ?? [],
		})) as SerializedSpamUserRow[];
	}
	return plain as SerializedSpamUserRow[];
};

const getCommunityBansForUserIds = async (
	userIds: string[],
): Promise<Map<string, types.SpamUserCommunityBan[]>> => {
	const bans = await CommunityBan.findAll({
		raw: true,
		where: { userId: { [Op.in]: userIds }, status: 'active' },
		attributes: ['id', 'userId', 'reason', 'reasonText', 'status', 'createdAt'],
		include: [
			{ model: Community, as: 'community', attributes: ['subdomain', 'title'] },
			{
				model: User,
				as: 'actor',
				attributes: ['id', 'fullName', 'slug'],
			},
			// very elegant
			{
				model: ThreadComment,
				as: 'sourceThreadComment',
				attributes: ['id', 'text'],
				include: [
					{
						model: Thread,
						as: 'thread',
						attributes: ['id'],
						include: [
							{
								model: Discussion,
								as: 'discussion',
								attributes: ['id'],
								include: [
									{
										model: Pub,
										as: 'pub',
										attributes: ['slug', 'title'],
									},
								],
							},
						],
					},
				],
			},
		],
	});

	const map = new Map<string, types.SpamUserCommunityBan[]>();
	for (const r of bans) {
		const raw = r as any;
		// this raw stuff is a bit rough, but it's much more performant with these deeply nested includes
		const commentText = raw['sourceThreadComment.text'] as string | undefined;
		const entry: types.SpamUserCommunityBan = {
			id: raw.id,
			communityTitle: raw['community.title'] ?? null,
			communitySubdomain: raw['community.subdomain'] ?? 'unknown',
			reason: raw.reason,
			reasonText: raw.reasonText ?? null,
			status: raw.status,
			createdAt: raw.createdAt,
			actorName: raw['actor.fullName'] ?? null,
			actorSlug: raw['actor.slug'] ?? null,
			sourceCommentText: commentText || null,
			sourceCommentPubSlug: raw['sourceThreadComment.thread.discussion.pub.slug'] ?? null,
			sourceCommentPubTitle: raw['sourceThreadComment.thread.discussion.pub.title'] ?? null,
		};
		const existing = map.get(raw.userId);
		if (existing) {
			existing.push(entry);
		} else {
			map.set(raw.userId, [entry]);
		}
	}
	return map;
};

/**
 * for searching by community in the user dashboard
 * not really the same as what we usually call "CommunityAffiliation", which only looks at membership and pub attribution
 */
export const getAffiliationForUserIds = async (
	userIds: string[],
): Promise<Map<string, types.SpamUserAffiliation>> => {
	const [members, attributions, discussions] = await Promise.all([
		Member.findAll({
			raw: true,
			where: { userId: { [Op.in]: userIds } },
			attributes: ['userId', 'communityId'],
			include: [{ model: Community, as: 'community', attributes: ['subdomain'] }],
		}),
		PubAttribution.findAll({
			raw: true,
			where: { userId: { [Op.in]: userIds } },
			attributes: ['userId'],
			include: [
				{
					model: Pub,
					as: 'pub',
					attributes: ['communityId'],
					include: [{ model: Community, as: 'community', attributes: ['subdomain'] }],
				},
			],
		}),
		Discussion.findAll({
			raw: true,
			where: { userId: { [Op.in]: userIds } },
			attributes: ['userId', 'pubId'],
			include: [
				{
					model: Pub,
					as: 'pub',
					attributes: ['communityId'],
					include: [{ model: Community, as: 'community', attributes: ['subdomain'] }],
				},
			],
		}),
	]);
	const map = new Map<string, types.SpamUserAffiliation>();
	for (const uid of userIds) {
		const subdomains = new Set<string>();
		let pubCount = 0;
		let discussionCount = 0;
		for (const m of members) {
			if (m.userId === uid) {
				const subdomain = m['community.subdomain'];
				if (subdomain) {
					subdomains.add(subdomain);
				}
			}
		}
		for (const a of attributions) {
			if (a.userId === uid) {
				pubCount += 1;

				const subdomain = a['pub.community.subdomain'];
				if (subdomain) {
					subdomains.add(subdomain);
				}
			}
		}
		for (const d of discussions) {
			if (d.userId === uid) {
				discussionCount += 1;
				const subdomain = d['pub.community.subdomain'];
				if (subdomain) {
					subdomains.add(subdomain);
				}
			}
		}
		map.set(uid, {
			communitySubdomains: Array.from(subdomains).slice(0, 10),
			pubCount,
			discussionCount,
		});
	}
	return map;
};

export const getRecentDiscussionsForUser = async (
	userId: string,
	limit = 3,
): Promise<types.RecentDiscussion[]> => {
	const discussions = await Discussion.findAll({
		where: { userId },
		attributes: ['id', 'title', 'createdAt'],
		order: [['createdAt', 'DESC']],
		limit,
		include: [
			{
				model: Pub,
				as: 'pub',
				attributes: ['title', 'slug'],
				include: [{ model: Community, as: 'community', attributes: ['subdomain'] }],
			},
			{
				model: Thread,
				as: 'thread',
				attributes: ['id'],
				include: [
					{
						model: ThreadComment,
						as: 'comments',
						attributes: ['text'],
						limit: 1,
						order: [['createdAt', 'ASC']],
					},
				],
			},
		],
	});

	return discussions.map((d) => {
		const json = d.toJSON();
		return {
			id: json.id,
			title: json.title,
			createdAt: json.createdAt,
			pubTitle: json.pub?.title ?? null,
			pubSlug: json.pub?.slug ?? null,
			communitySubdomain: json.pub?.community?.subdomain ?? null,
			firstCommentText: json.thread?.comments?.[0]?.text ?? null,
		};
	});
};

export const getRecentDiscussionsForUserRaw = async (userId: string, limit = 3) => {
	const comments = await ThreadComment.findAll({
		where: { userId },
		attributes: ['id', 'text', 'content', 'createdAt'],
		order: [['createdAt', 'DESC']],
		limit,
		include: [
			{
				model: Thread,
				as: 'thread',
				attributes: ['id'],
				include: [
					{
						model: Discussion,
						as: 'discussion',
						attributes: ['id'],
						include: [
							{
								model: Pub,
								as: 'pub',
								attributes: ['slug', 'title'],
							},
						],
					},
				],
			},
		],
		raw: true,
	});

	return comments.map((c) => {
		const json = c as any;
		return {
			id: json.id as string,
			text: json.text as string,
			content: json.content as types.DocJson,
			createdAt: json.createdAt as string,
			discussionId: (json['pub.thread.discussion.id'] as string) ?? null,
			pubTitle: (json['pub.thread.discussion.pub.title'] as string) ?? null,
			pubSlug: (json['pub.thread.discussion.pub.slug'] as string) ?? null,
			communitySubdomain:
				(json['pub.thread.discussion.pub.community.subdomain'] as string) ?? null,
		};
	});
};
