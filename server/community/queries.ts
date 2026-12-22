import type { z } from 'zod';

import type * as types from 'types';
import type { communityCreateSchema, communityUpdateSchema } from 'utils/api/schemas/community';

import { Op, QueryTypes } from 'sequelize';
import uuidv4 from 'uuid/v4';

import {
	Collection,
	CollectionAttribution,
	Community,
	Member,
	Page,
	Pub,
	PubAttribution,
	type User,
	WorkerTask,
} from 'server/models';
import { getCommunityIdsFromOrgMemberships } from 'server/orgMember/queries';
import { sequelize } from 'server/sequelize';
import { getSpamTagForCommunity } from 'server/spamTag/communityQueries';
import { defer } from 'server/utils/deferred';
import { BadRequestError } from 'server/utils/errors';
import { subscribeUser } from 'server/utils/mailchimp';
import { postToSlackAboutNewCommunity } from 'server/utils/slack';
import { addWorkerTask } from 'server/utils/workers';
import { isProd } from 'utils/environment';
import { generateAccessHash } from 'utils/hashes';
import { slugifyString } from 'utils/strings';

const forbiddenSubdomains = [
	'v1',
	'v2',
	'v3',
	'v4',
	'v5',
	'v6',
	'v7',
	'v8',
	'www',
	'dev',
	'analytics',
	'assets',
	'jake',
	'resize',
	'help',
	'testing',
	'test',
];

export class CommunityURLAlreadyExistsError extends Error {}

export const getCommunity = (communityId: string) => {
	return Community.findOne({
		where: { id: communityId },
	});
};

export const getAdminCommunitiesForUser = async (userId: string) => {
	const memberships = await Member.findAll({
		where: { userId, permissions: 'admin', communityId: { [Op.ne]: null } },
		attributes: ['communityId'],
		raw: true,
	});
	const directIds = memberships.map((m) => m.communityId).filter(Boolean) as string[];
	const orgIds = await getCommunityIdsFromOrgMemberships(userId, ['admin']);
	const communityIds = [...new Set([...directIds, ...orgIds])];
	if (communityIds.length === 0) {
		return [];
	}
	return Community.findAll({
		where: { id: communityIds },
		attributes: ['id', 'title', 'subdomain'],
		order: [['title', 'ASC']],
	});
};

export const createCommunity = async (
	inputValues: z.infer<typeof communityCreateSchema>,
	userData: User,
	alertAndSubscribe = true,
) => {
	const newCommunityId = uuidv4();
	const homePageId = uuidv4();
	const subdomain = slugifyString(inputValues.subdomain);
	if (forbiddenSubdomains.includes(subdomain)) {
		throw new CommunityURLAlreadyExistsError('URL already used');
	}
	const existingCommunity = await Community.findOne({
		where: { subdomain },
		attributes: ['id', 'subdomain'],
	});
	if (existingCommunity) {
		throw new CommunityURLAlreadyExistsError('URL already used');
	}
	const description = inputValues.description?.substring(0, 280).replace(/\n/g, ' ') || '';
	await Community.create(
		{
			id: newCommunityId,
			subdomain,
			title: inputValues.title,
			description,
			headerLogo: inputValues.headerLogo,
			heroLogo: inputValues.heroLogo,
			heroTitle: inputValues.heroLogo ? '' : inputValues.title,
			hideHeaderLogo: true,
			heroText: description,
			accentColorLight: inputValues.accentColorLight ?? '#ffffff',
			accentColorDark: inputValues.accentColorDark ?? '#000000',
			navigation: [{ type: 'page', id: homePageId }],
			hideCreatePubButton: true,
		},
		{ actorId: userData.id },
	);
	const newCommunityHomeLayout = JSON.parse(
		'[{"id":"kruw36cv","type":"text","content":{"text":{"type":"doc","attrs":{"meta":{}},"content":[{"type":"heading","attrs":{"level":1,"fixedId":"","id":"welcome-to-your-new-community"},"content":[{"type":"text","text":"🎉 Welcome to your new Community! 🎉"}]},{"type":"paragraph","attrs":{"class":null},"content":[{"type":"text","text":"To get started, click the "},{"type":"text","marks":[{"type":"strong"}],"text":"Dashboard"},{"type":"text","text":" button in the top-right corner, and then the "},{"type":"text","marks":[{"type":"strong"}],"text":"Community"},{"type":"text","text":" scope. Here are the basic concepts:"}]},{"type":"bullet_list","content":[{"type":"list_item","content":[{"type":"paragraph","attrs":{"class":null},"content":[{"type":"text","text":"Your "},{"type":"text","marks":[{"type":"strong"}],"text":"Community "},{"type":"text","text":"is the workspace where you invite collaborators, design your pages, and write, edit and publish your work. Communities are designed to be flexible, and can host anything from a "},{"type":"text","marks":[{"type":"link","attrs":{"href":"https://sharenthood.mitpress.mit.edu/","title":null,"target":null}}],"text":"book"},{"type":"text","text":" or "},{"type":"text","marks":[{"type":"link","attrs":{"href":"http://millie.pubpub.org/","title":null,"target":null}}],"text":"conference"},{"type":"text","text":" to an ongoing "},{"type":"text","marks":[{"type":"link","attrs":{"href":"https://hdsr.mitpress.mit.edu","title":null,"target":null}}],"text":"journal"},{"type":"text","text":", "},{"type":"text","marks":[{"type":"link","attrs":{"href":"https://punctumbooks.pubpub.org","title":null,"target":null}}],"text":"blog"},{"type":"text","text":", "},{"type":"text","marks":[{"type":"link","attrs":{"href":"https://covid-19.mitpress.mit.edu","title":null,"target":null}}],"text":"collection of books"},{"type":"text","text":", and "},{"type":"text","marks":[{"type":"link","attrs":{"href":"https://pubpub.org/explore","title":null,"target":null}}],"text":"much more"},{"type":"text","text":"."}]}]},{"type":"list_item","content":[{"type":"paragraph","attrs":{"class":null},"content":[{"type":"text","text":"The "},{"type":"text","marks":[{"type":"strong"}],"text":"Dashboard"},{"type":"text","text":" is where you manage your Community. Pubs, Collections, and your Community as a whole have dashboards where you can filter and search, see important information, change settings, and invite collaborators ("},{"type":"text","marks":[{"type":"link","attrs":{"href":"/dash/overview","title":null,"target":null}}],"text":"Community Overview Dashboard"},{"type":"text","text":")."}]}]},{"type":"list_item","content":[{"type":"paragraph","attrs":{"class":null},"content":[{"type":"text","marks":[{"type":"strong"}],"text":"Pubs"},{"type":"text","text":" are the main type of document to use for your work. Pubs allow you to write with collaborators in real-time and invite others to leave feedback in the form of discussion threads and inline annotations (view, create, and filter your Pubs from the "},{"type":"text","marks":[{"type":"link","attrs":{"href":"/dash/overview","title":null,"target":null}}],"text":"Community Overview Dashboard"},{"type":"text","text":")."}]}]},{"type":"list_item","content":[{"type":"paragraph","attrs":{"class":null},"content":[{"type":"text","marks":[{"type":"strong"}],"text":"Pages"},{"type":"text","text":" are for static content (like an about page) and displaying your Pubs (like an issue page). You can customize the layout of individual Pages, including what Pubs/Collections to show ("},{"type":"text","marks":[{"type":"link","attrs":{"href":"/dash/pages/home","title":null,"target":null}}],"text":"Pages tab"},{"type":"text","text":")."}]}]},{"type":"list_item","content":[{"type":"paragraph","attrs":{"class":null},"content":[{"type":"text","marks":[{"type":"strong"}],"text":"Collections"},{"type":"text","text":" are for organizing your Pubs into groups – for example, a journal issue, book, or blog section – and applying common metadata to them. You can associate a Collection with a Page to display thematic groups like journal issues (view, create, and filter your Collections from the "},{"type":"text","marks":[{"type":"link","attrs":{"href":"/dash/overview","title":null,"target":null}}],"text":"Community Overview Dashboard"},{"type":"text","text":")."}]}]},{"type":"list_item","content":[{"type":"paragraph","attrs":{"class":null},"content":[{"type":"text","text":"You can add additional "},{"type":"text","marks":[{"type":"strong"}],"text":"Members "},{"type":"text","text":"to your entire Community, or to a single Collection or Pub, and give them permissions ranging from read-only to total control ("},{"type":"text","marks":[{"type":"link","attrs":{"href":"/dash/members","title":null,"target":null}}],"text":"Members tab"},{"type":"text","text":")."}]}]},{"type":"list_item","content":[{"type":"paragraph","attrs":{"class":null},"content":[{"type":"text","text":"You can customize your Community "},{"type":"text","marks":[{"type":"strong"}],"text":"Settings"},{"type":"text","text":" with your own colors, images, navigation bar, footer, etc. ("},{"type":"text","marks":[{"type":"link","attrs":{"href":"/dash/settings","title":null,"target":null}}],"text":"Settings tab"},{"type":"text","text":")."}]}]}]},{"type":"paragraph","attrs":{"class":null},"content":[{"type":"text","text":"Or - begin by creating a"},{"type":"text","marks":[{"type":"strong"}],"text":" "},{"type":"text","text":"Pub using the "},{"type":"text","marks":[{"type":"strong"}],"text":"Create Pub"},{"type":"text","text":" button in the top-right corner. Pubs give you the opportunity to edit your documents in real-time with others, and are private until you "},{"type":"text","marks":[{"type":"strong"}],"text":"Publish"},{"type":"text","text":" them."}]}]},"align":"left","title":"🎉 Welcome to your new Community! 🎉","width":"wide"}},{"id":"xw3itri0","type":"pubs","content":{"limit":0,"title":"","pubIds":[],"collectionIds":[],"pubPreviewType":"medium"}}]',
	);
	const newpage = {
		id: homePageId,
		title: 'Home',
		slug: '',
		communityId: newCommunityId,
		isPublic: true,
		layout: newCommunityHomeLayout,
		viewHash: generateAccessHash(),
	};
	await Page.create(newpage);
	if (alertAndSubscribe) {
		defer(async () => {
			if (isProd()) {
				subscribeUser(userData.email, 'be26e45660', ['Community Admins']);
			}
			const spamTag = await getSpamTagForCommunity(newCommunityId);
			await postToSlackAboutNewCommunity({
				title: inputValues.title,
				subdomain,
				adminName: userData.fullName,
				adminEmail: userData.email,
				spamScore: spamTag?.spamScore,
				description,
				heroLogo: inputValues.heroLogo,
				accentColorDark: inputValues.accentColorDark,
			});
		});
	}
	await Member.create(
		{
			communityId: newCommunityId,
			userId: userData.id,
			permissions: 'admin',
		},
		{ hooks: false },
	);
	return { subdomain };
};

export const updateCommunity = async (
	inputValues: z.infer<typeof communityUpdateSchema>,
	updatePermissions,
	actorId = null,
) => {
	// Filter to only allow certain fields to be updated
	const filteredValues = {};
	Object.keys(inputValues).forEach((key) => {
		if (updatePermissions.includes(key)) {
			filteredValues[key] = inputValues[key];
		}
	});
	// @ts-expect-error ts-migrate(2339) FIXME: Property 'subdomain' does not exist on type '{}'.
	if (filteredValues.subdomain) {
		// @ts-expect-error ts-migrate(2339) FIXME: Property 'subdomain' does not exist on type '{}'.
		const subdomain = slugifyString(filteredValues.subdomain);
		if (forbiddenSubdomains.includes(subdomain)) {
			const community = await getCommunity(inputValues.communityId);
			if (community?.subdomain !== subdomain) {
				throw new BadRequestError(new Error('URL already used'));
			}
		}
		// @ts-expect-error ts-migrate(2339) FIXME: Property 'subdomain' does not exist on type '{}'.
		filteredValues.subdomain = subdomain;
	}

	await Community.update(filteredValues, {
		where: { id: inputValues.communityId },
		actorId,
		individualHooks: true,
	});
	return filteredValues;
};

export const isUserAffiliatedWithCommunity = async (userId: string, communityId: string) => {
	const promises = [
		Member.count({
			where: {
				communityId,
				userId,
			},
		}),

		Member.count({
			where: {
				userId,
			},
			include: [
				{
					model: Pub,
					as: 'pub',
					where: {
						communityId,
					},
				},
			],
		}),

		Member.count({
			where: {
				userId,
			},
			include: [
				{
					model: Collection,
					as: 'collection',
					where: {
						communityId,
					},
				},
			],
		}),

		PubAttribution.count({
			where: {
				userId,
			},
			include: [
				{
					model: Pub,
					as: 'pub',
					where: {
						communityId,
					},
				},
			],
		}),

		CollectionAttribution.count({
			where: {
				userId,
			},
			include: [
				{
					model: Collection,
					as: 'collection',
					where: {
						communityId,
					},
				},
			],
		}),
	];
	const counts = await Promise.all(promises);

	const isHere = counts.some((c) => c > 0);
	return isHere;
};

export const isUserAffiliatedWithAnyCommunity = async (userId: string) => {
	const result = await sequelize.query<{ isAffiliated: boolean }>(
		`
		SELECT EXISTS (
			SELECT 1
			FROM "Members" m
			WHERE m."userId" = :userId
				AND m."communityId" IS NOT NULL
		)
		OR EXISTS (
			SELECT 1
			FROM "Members" m
			INNER JOIN "Pubs" p ON p."id" = m."pubId"
			WHERE m."userId" = :userId
				AND p."communityId" IS NOT NULL
		)
		OR EXISTS (
			SELECT 1
			FROM "Members" m
			INNER JOIN "Collections" c ON c."id" = m."collectionId"
			WHERE m."userId" = :userId
				AND c."communityId" IS NOT NULL
		)
		OR EXISTS (
			SELECT 1
			FROM "PubAttributions" pa
			INNER JOIN "Pubs" p ON p."id" = pa."pubId"
			WHERE pa."userId" = :userId
				AND p."communityId" IS NOT NULL
		)
		OR EXISTS (
			SELECT 1
			FROM "CollectionAttributions" ca
			INNER JOIN "Collections" c ON c."id" = ca."collectionId"
			WHERE ca."userId" = :userId
				AND c."communityId" IS NOT NULL
		) AS "isAffiliated";
		`,
		{
			replacements: { userId },
			type: QueryTypes.SELECT,
			plain: true,
		},
	);

	return Boolean(result?.isAffiliated);
};

/**
 * check whether the user is affiliated with at least one community that has
 * been manually approved (spam tag status = 'confirmed-not-spam').
 *
 * this is stricter than isUserAffiliatedWithAnyCommunity: it prevents spam
 * users from getting a visible profile just by being part of an unreviewed
 * or spam-flagged community.
 */
export const isUserAffiliatedWithApprovedCommunity = async (userId: string) => {
	const result = await sequelize.query<{ isAffiliated: boolean }>(
		`
		SELECT EXISTS (
			SELECT 1
			FROM "Members" m
			INNER JOIN "Communities" cm ON cm."id" = m."communityId"
			INNER JOIN "SpamTags" st ON st."id" = cm."spamTagId"
			WHERE m."userId" = :userId
				AND st."status" = 'confirmed-not-spam'
		)
		OR EXISTS (
			SELECT 1
			FROM "Members" m
			INNER JOIN "Pubs" p ON p."id" = m."pubId"
			INNER JOIN "Communities" cm ON cm."id" = p."communityId"
			INNER JOIN "SpamTags" st ON st."id" = cm."spamTagId"
			WHERE m."userId" = :userId
				AND st."status" = 'confirmed-not-spam'
		)
		OR EXISTS (
			SELECT 1
			FROM "Members" m
			INNER JOIN "Collections" c ON c."id" = m."collectionId"
			INNER JOIN "Communities" cm ON cm."id" = c."communityId"
			INNER JOIN "SpamTags" st ON st."id" = cm."spamTagId"
			WHERE m."userId" = :userId
				AND st."status" = 'confirmed-not-spam'
		)
		OR EXISTS (
			SELECT 1
			FROM "PubAttributions" pa
			INNER JOIN "Pubs" p ON p."id" = pa."pubId"
			INNER JOIN "Communities" cm ON cm."id" = p."communityId"
			INNER JOIN "SpamTags" st ON st."id" = cm."spamTagId"
			WHERE pa."userId" = :userId
				AND st."status" = 'confirmed-not-spam'
		)
		OR EXISTS (
			SELECT 1
			FROM "CollectionAttributions" ca
			INNER JOIN "Collections" c ON c."id" = ca."collectionId"
			INNER JOIN "Communities" cm ON cm."id" = c."communityId"
			INNER JOIN "SpamTags" st ON st."id" = cm."spamTagId"
			WHERE ca."userId" = :userId
				AND st."status" = 'confirmed-not-spam'
		) AS "isAffiliated";
		`,
		{
			replacements: { userId },
			type: QueryTypes.SELECT,
			plain: true,
		},
	);

	return Boolean(result?.isAffiliated);
};

export const iterAllCommunities = async function* (limit = 10): AsyncGenerator<types.Community[]> {
	let offset = 0;
	while (true) {
		// biome-ignore lint/performance/noAwaitInLoops: shhhhhh
		const communities = await Community.findAll({
			limit,
			offset,
			raw: true,
		});
		yield communities as types.Community[];
		if (communities.length < limit) break;
		offset += limit;
	}
};

export const getOrStartCommunityExportTask = async (communityId: string, key: string) => {
	const pendingTask = await WorkerTask.findOne({
		where: {
			type: 'communityExport',
			input: {
				communityId,
			},
			isProcessing: true,
			error: null,
		},
		order: [['createdAt', 'DESC']],
	});

	if (pendingTask) {
		return pendingTask;
	}

	const workerTask = await addWorkerTask({
		type: 'communityExport',
		input: { communityId, key },
	});

	return workerTask;
};

export const getCommunityExports = async (communityId: string) => {
	const archives = await WorkerTask.findAll({
		where: {
			// Include legacy 'archive' type for backward compat with pre-rename records
			type: { [Op.in]: ['communityExport', 'archive'] },
			input: {
				communityId,
			},
		},
		attributes: ['id', 'createdAt', 'isProcessing', 'output', 'error'],
		order: [['createdAt', 'DESC']],
		limit: 20,
	});
	return archives;
};
