import type * as types from 'types';

import { Op } from 'sequelize';

import { Collection, Community, CrossrefDepositRecord, Pub } from 'server/models';
import { escapeLikePattern } from 'server/utils/escapeLikePattern';
import createDoi from 'utils/crossref/createDoi';

type DoiKind = 'pub' | 'collection';

const isSameDoi = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Whether a pub or collection of another community has this DOI. */
const isDoiUsedByAnotherCommunity = async (doi: string, communityId: string) => {
	const matchesDoi = { [Op.iLike]: `%${escapeLikePattern(doi.trim())}` };
	const [pubCount, collectionCount] = await Promise.all([
		Pub.count({ where: { doi: matchesDoi, communityId: { [Op.ne]: communityId } } }),
		Collection.count({
			where: {
				communityId: { [Op.ne]: communityId },
				[Op.or]: [{ doi: matchesDoi }, { metadata: { doi: matchesDoi } }],
			},
		}),
	]);
	return pubCount + collectionCount > 0;
};

const generatedDoiPattern = /^10\.\d+\/([0-9a-f]{8})(\.[0-9a-f]{8})?$/i;

/** Whether this is the DOI PubPub generates for another community, or for a work in one. */
const isDoiGeneratedForAnotherCommunity = async (doi: string, communityId: string) => {
	const idStart = generatedDoiPattern.exec(doi)?.[1];
	if (!idStart) {
		return false;
	}
	const communityCount = await Community.count({
		where: {
			id: {
				[Op.between]: [
					`${idStart}-0000-0000-0000-000000000000`,
					`${idStart}-ffff-ffff-ffff-ffffffffffff`,
				],
				[Op.ne]: communityId,
			},
		},
	});
	return communityCount > 0;
};

const wasDepositedWithDoi = async (
	target: { crossrefDepositRecordId?: string | null },
	kind: DoiKind,
	doi: string,
) => {
	const record =
		target.crossrefDepositRecordId &&
		(await CrossrefDepositRecord.findByPk(target.crossrefDepositRecordId));
	const previousDoi = record && (record.depositJson as any)?.dois?.[kind];
	return typeof previousDoi === 'string' && isSameDoi(previousDoi, doi);
};

/** Whether PubPub's own Crossref login may be used to register this DOI for the target. */
export const canRegisterDoi = async (options: {
	community: types.Community;
	depositTarget?: types.DepositTarget | null;
	kind: DoiKind;
	target: any;
	doi: string;
}) => {
	const { community, depositTarget, kind, target, doi } = options;
	if (/\s/.test(doi)) {
		return false;
	}
	const hasOwnLogin =
		!!depositTarget?.username && !!depositTarget.password && !!depositTarget.passwordInitVec;
	return (
		hasOwnLogin ||
		isSameDoi(doi, createDoi(community, target, depositTarget ?? undefined)) ||
		(await wasDepositedWithDoi(target, kind, doi)) ||
		!(
			(await isDoiUsedByAnotherCommunity(doi, community.id)) ||
			(await isDoiGeneratedForAnotherCommunity(doi, community.id))
		)
	);
};
