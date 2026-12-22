import { PubEdge } from 'server/models';
import { canViewPub } from 'server/pub/permissions';
import { ForbiddenError } from 'server/utils/errors';
import { getScope } from 'server/utils/queryHelpers';
import { expect } from 'utils/assert';

export const canManagePubEdges = (scope) => scope.activePermissions.canManage;

export const canCreatePubEdge = async ({
	pubId,
	targetPubId,
	userId,
}: {
	pubId: string;
	targetPubId?: string | null;
	userId: string;
}) => {
	const scope = await getScope({ pubId, loginId: userId });
	return (
		canManagePubEdges(scope) &&
		(!targetPubId || (await canViewPub({ userId, pubId: targetPubId })))
	);
};

export const canViewPubEdge = async ({
	edge,
	userId,
}: {
	edge: { pubId: string; targetPubId?: string | null };
	userId?: string | null;
}) =>
	(await canViewPub({ userId, pubId: edge.pubId })) &&
	(!edge.targetPubId || (await canViewPub({ userId, pubId: edge.targetPubId })));

export const canUpdateOrDestroyPubEdge = async ({
	pubEdgeId,
	userId,
	pubId,
}: {
	pubEdgeId: string;
	userId: string;
	pubId?: string | null;
}) => {
	const edge = expect(await PubEdge.findOne({ where: { id: pubEdgeId } }));
	// An edge can't be moved to another pub
	if (pubId && pubId !== edge.pubId) {
		return false;
	}
	const scope = await getScope({ pubId: edge.pubId, loginId: userId });
	return canManagePubEdges(scope);
};

export const canApprovePubEdgeWithTargetPubId = async ({
	targetPubId,
	userId,
}: {
	targetPubId?: string | null;
	userId: string;
}) => {
	if (targetPubId) {
		try {
			const scope = await getScope({ pubId: targetPubId, loginId: userId });
			return canManagePubEdges(scope);
		} catch (err) {
			// The target may be in a community this request can't act on
			if (err instanceof ForbiddenError) {
				return false;
			}
			throw err;
		}
	}
	return false;
};

export const canApprovePubEdge = async ({
	pubEdgeId,
	userId,
}: {
	pubEdgeId: string;
	userId: string;
}) => {
	const { targetPubId } = expect(await PubEdge.findOne({ where: { id: pubEdgeId } }));
	return canApprovePubEdgeWithTargetPubId({ targetPubId: expect(targetPubId), userId });
};
