import type * as types from 'types';
import type { CollectionLayout } from 'utils/layout';

import type { collectionUpdatePremission } from './permissions';

import {
	Collection,
	CollectionAttribution,
	Community,
	includeUserModel,
	Page,
	WorkerTask,
} from 'server/models';
import { sanitizeLayoutBlocks } from 'server/page/sanitizePageHtml';
import { BadRequestError, PubPubError } from 'server/utils/errors';
import { findAcceptableSlug, slugIsAvailable } from 'server/utils/slugs';
import { expect } from 'utils/assert';
import { normalizeMetadataToKind } from 'utils/collections/metadata';
import { generateAccessHash, generateHash } from 'utils/hashes';
import { slugifyString } from 'utils/strings';

export const generateDefaultCollectionLayout = (): CollectionLayout => {
	return {
		isNarrow: false,
		blocks: [
			{
				id: generateHash(8),
				type: 'collection-header',
				content: {},
			},
			{
				type: 'pubs',
				id: generateHash(8),
				content: {
					sort: 'collection-rank',
					pubPreviewType: 'medium',
				},
			},
		],
	};
};

const assertPageInCommunity = async (pageId: string, communityId?: string) => {
	const page = await Page.findOne({ where: { id: pageId, communityId }, attributes: ['id'] });
	if (!page) {
		throw new BadRequestError(new Error('The page must belong to the same community'));
	}
};

export const createCollection = async (
	{
		communityId,
		title,
		kind,
		pageId = null,
		doi = null,
		/** @default false */
		isPublic = false,
		/** @default true */
		isRestricted = true,
		id = null,
		slug = null,
	}: {
		communityId: string;
		title: string;
		kind: types.CollectionKind;
		pageId?: string | null;
		doi?: string | null;
		isPublic?: boolean | null;
		isRestricted?: boolean | null;
		id?: string | null;
		slug?: string | null;
	},
	actorId?: string,
) => {
	if (title) {
		const desiredSlug = slug || slugifyString(title);
		const slugStatus = await slugIsAvailable({
			slug: desiredSlug,
			communityId,
			activeElementId: id,
		});

		if (slugStatus === 'reserved') {
			throw new PubPubError.ForbiddenSlugError(desiredSlug, slugStatus);
		}
	}
	if (pageId) {
		await assertPageInCommunity(pageId, communityId);
	}
	return Community.findOne({ where: { id: communityId } }).then(async (community) => {
		const normalizedTitle = title.trim();
		const collection = {
			title: normalizedTitle,
			slug: await findAcceptableSlug(slug || slugifyString(title), communityId),
			isRestricted,
			isPublic,
			viewHash: generateAccessHash(),
			editHash: generateAccessHash(),
			communityId,
			pageId,
			doi,
			kind,
			layout: generateDefaultCollectionLayout(),
			...(id && { id }),
		};
		const metadata = normalizeMetadataToKind({}, kind, {
			community,
			collection,
		});
		return Collection.create({ ...collection, metadata }, { returning: true, actorId });
	});
};

export const updateCollection = async (
	inputValues: types.UpdateParams<Collection> & { collectionId: string },
	updatePermissions: typeof collectionUpdatePremission,
	actorId?: string | null,
) => {
	// Filter to only allow certain fields to be updated
	const filteredValues = {} as Pick<typeof inputValues, (typeof updatePermissions)[number]>;
	Object.keys(inputValues).forEach((key) => {
		if (updatePermissions.some((k) => k === key)) {
			filteredValues[key] = inputValues[key];
		}
	});

	if (filteredValues.layout?.blocks) {
		filteredValues.layout = {
			...filteredValues.layout,
			blocks: sanitizeLayoutBlocks(filteredValues.layout.blocks),
		};
	}

	if (filteredValues.pageId) {
		await assertPageInCommunity(filteredValues.pageId, inputValues.communityId);
	}

	if (filteredValues.slug) {
		filteredValues.slug = slugifyString(filteredValues.slug);
		const slugStatus = await slugIsAvailable({
			slug: filteredValues.slug,
			communityId: inputValues.communityId,
			activeElementId: inputValues.collectionId,
		});

		if (slugStatus !== 'available') {
			throw new PubPubError.ForbiddenSlugError(expect(filteredValues.slug), slugStatus);
		}
	}
	await Collection.update(filteredValues, {
		where: { id: inputValues.collectionId },
		individualHooks: true,
		actorId,
	});
	return filteredValues;
};

export const destroyCollection = (inputValues, actorId?: string) => {
	return Collection.destroy({
		where: { id: inputValues.collectionId },
		individualHooks: true,
		actorId,
	});
};

const findCollectionOptions = {
	include: [
		{
			model: CollectionAttribution,
			as: 'attributions',
			include: [includeUserModel({ as: 'user', required: false })],
		},
		{ model: Community, as: 'community' },
	],
};

export const findCollection = (collectionId: string) =>
	Collection.findOne({ where: { id: collectionId }, ...findCollectionOptions }) as Promise<
		types.DefinitelyHas<Collection, 'community' | 'attributions'>
	>;

export const getCollectionExports = (collectionId: string) =>
	WorkerTask.findAll({
		where: { type: 'collectionExport', input: { collectionId } },
		attributes: ['id', 'createdAt', 'isProcessing', 'output', 'error'],
		order: [['createdAt', 'DESC']],
		limit: 20,
	});
