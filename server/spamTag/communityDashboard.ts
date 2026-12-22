import type * as types from 'types';

import { Op } from 'sequelize';

import { Community, SpamTag } from 'server/models';

const orderableFields = {
	'community-created-at': ['createdAt'],
	'spam-status-updated-at': [{ model: SpamTag, as: 'spamTag' }, 'statusUpdatedAt'],
	'spam-score': [{ model: SpamTag, as: 'spamTag' }, 'spamScore'],
	'approval-requested-at': [{ model: SpamTag, as: 'spamTag' }, 'approvalRequestedAt'],
} as const;

const getWhereQueryPartForUrl = (searchTerm: string) => {
	let url: URL;
	try {
		url = new URL(searchTerm);
	} catch (_err: unknown) {
		return [];
	}
	if (url.hostname.endsWith('.pubpub.org')) {
		const subdomain = url.hostname.replace('.pubpub.org', '');
		return [{ subdomain }];
	}
	return [{ domain: url.hostname }];
};

const getWhereQueryPartForFreeformEntry = (searchTerm: string) => {
	const normalizedQuery = `%${searchTerm.trim()}%`;
	return {
		[Op.or]: [
			{ title: { [Op.iLike]: normalizedQuery } },
			{ subdomain: { [Op.iLike]: normalizedQuery } },
			{ domain: { [Op.iLike]: normalizedQuery } },
		],
	};
};

const getCommunityWhereQuery = (searchTerm: undefined | string) => {
	if (searchTerm) {
		return {
			where: {
				[Op.or]: [
					getWhereQueryPartForFreeformEntry(searchTerm),
					getWhereQueryPartForUrl(searchTerm),
				],
			},
		};
	}
	return {};
};

const getSpamTagWhereQuery = (
	status: undefined | types.SpamStatus[],
	approvalRequested?: boolean,
) => {
	const where: Record<string, any> = {};
	if (status) {
		where.status = { [Op.in]: status };
	}
	if (approvalRequested === true) {
		where.approvalRequestedAt = { [Op.ne]: null };
	}
	if (Object.keys(where).length === 0) {
		return {};
	}
	return { where };
};

type OrderFields = (typeof orderableFields)[keyof typeof orderableFields];
const getQueryOrdering = (ordering: types.SpamCommunityQueryOrdering) => {
	const { field } = ordering;
	const direction = ordering.direction === 'ASC' ? 'ASC' : 'DESC';
	const orderableField =
		orderableFields[field as keyof typeof orderableFields] ??
		orderableFields['community-created-at'];
	return [[...orderableField, direction]] as [OrderFields[number], 'ASC' | 'DESC'][];
};

export const queryCommunitiesForSpamManagement = async (query: types.SpamCommunityQuery) => {
	const { limit, offset, ordering, status, searchTerm, approvalRequested } = query;
	const { rows, count } = await Community.findAndCountAll({
		...getCommunityWhereQuery(searchTerm),
		attributes: ['id', 'title', 'subdomain', 'domain', 'description', 'createdAt'],
		limit,
		offset,
		order: getQueryOrdering(ordering),
		include: [
			{
				model: SpamTag,
				as: 'spamTag',
				required: true,
				...getSpamTagWhereQuery(status, approvalRequested),
			},
		],
	});
	return {
		communities: rows as types.DefinitelyHas<Community, 'spamTag'>[],
		totalCount: count,
	};
};
