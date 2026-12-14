import type { CollectionAttributionCreationParams, UpdateParams } from 'types';

import type { Permissions } from './permissions';

import { CollectionAttribution, includeUserModel } from 'server/models';
import { NotFoundError } from 'server/utils/errors';
import { expect } from 'utils/assert';
import ensureUserForAttribution from 'utils/ensureUserForAttribution';

export const getCollectionAttributions = (collectionId: string) =>
	CollectionAttribution.findAll({ where: { collectionId } });

export const createCollectionAttribution = async (
	inputValues: CollectionAttributionCreationParams,
) => {
	const newAttribution = await CollectionAttribution.create({
		userId: inputValues.userId,
		collectionId: inputValues.collectionId,
		name: inputValues.name,
		order: inputValues.order,
	});
	const populatedCollectionAttribution = expect(
		await CollectionAttribution.findOne({
			where: { id: newAttribution.id },
			attributes: { exclude: ['updatedAt'] },
			include: [includeUserModel({ required: false, as: 'user' })],
		}),
	);

	const populatedCollectionAttributionJson = populatedCollectionAttribution.toJSON();

	if (populatedCollectionAttribution.user) {
		return populatedCollectionAttributionJson;
	}
	return ensureUserForAttribution(populatedCollectionAttributionJson);
};

export const updateCollectionAttribution = async (
	inputValues: UpdateParams<CollectionAttribution> & {
		collectionAttributionId: string;
		collectionId: string;
	},
	updatePermissions: Permissions['update'],
) => {
	// Filter to only allow certain fields to be updated
	const filteredValues = {} as Pick<typeof inputValues, keyof typeof updatePermissions>;
	Object.keys(inputValues).forEach((key) => {
		if (updatePermissions && updatePermissions.some((update) => update === key)) {
			filteredValues[key] = inputValues[key];
		}
	});

	const where = {
		id: inputValues.collectionAttributionId,
		collectionId: inputValues.collectionId,
	};
	if (!(await CollectionAttribution.findOne({ where, attributes: ['id'] }))) {
		throw new NotFoundError();
	}
	await CollectionAttribution.update(filteredValues, { where });
	return filteredValues;
};

export const destroyCollectionAttribution = (inputValues: {
	collectionAttributionId: string;
	collectionId: string;
}) => {
	return CollectionAttribution.destroy({
		where: { id: inputValues.collectionAttributionId, collectionId: inputValues.collectionId },
	});
};
