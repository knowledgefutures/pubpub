import { initServer } from '@ts-rest/express';

import { PubEdge } from 'server/models';
import { canViewPub } from 'server/pub/permissions';
import { ForbiddenError, NotFoundError } from 'server/utils/errors';
import { stripAccessHashes } from 'server/utils/queryHelpers/stripAccessHashes';
import { contract } from 'utils/api/contract';

import {
	canApprovePubEdge,
	canApprovePubEdgeWithTargetPubId,
	canCreatePubEdge,
	canUpdateOrDestroyPubEdge,
	canViewPubEdge,
} from './permissions';
import { createPubEdge, destroyPubEdge, getPubEdgeById, updatePubEdge } from './queries';

const s = initServer();

/** Leaves out the target pub when the user can't see it */
const toVisibleEdge = async (edge: PubEdge, userId?: string | null) => {
	const { targetPub, ...rest } = stripAccessHashes(edge);
	return (await canViewPubEdge({ edge, userId })) ? { ...rest, targetPub } : rest;
};

export const pubEdgeServer = s.router(contract.pubEdge, {
	get: async ({ req }) => {
		const edgeId = req.params.id;
		const edge = await getPubEdgeById(edgeId);

		if (edge) {
			return { status: 200, body: await toVisibleEdge(edge, req.user?.id) };
		}

		throw new NotFoundError();
	},

	// @ts-expect-error FIXME: edge.targetPub.customPublishedAt is Date | null, but "should" be string | null
	// this turns into string | null when it goes through the API, so it's not a problem
	create: async ({ req, body }) => {
		const { pubId, pubIsParent, relationType, targetPubId, externalPublication } = body;
		const userId = req.user.id;
		const [canCreate, approvedByTarget] = await Promise.all([
			canCreatePubEdge({ userId, pubId, targetPubId }),
			canApprovePubEdgeWithTargetPubId({ targetPubId, userId }),
		]);
		if (canCreate) {
			const edge = await createPubEdge({
				pubId,
				targetPubId,
				externalPublication,
				pubIsParent,
				relationType,
				approvedByTarget,
				actorId: userId,
			});

			return { status: 201, body: stripAccessHashes(edge) };
		}
		throw new ForbiddenError();
	},

	update: async ({ req, body }) => {
		const {
			pubEdgeId,
			rank,
			pubId,
			pubIsParent,
			relationType,
			targetPubId,
			externalPublication,
		} = body;
		const userId = req.user.id;
		const canUpdateEdge = await canUpdateOrDestroyPubEdge({ pubEdgeId, userId, pubId });
		if (canUpdateEdge) {
			const existing = await PubEdge.findOne({
				where: { id: pubEdgeId },
				attributes: ['targetPubId'],
			});
			const isRetargeted = !!targetPubId && targetPubId !== existing?.targetPubId;
			if (isRetargeted && !(await canViewPub({ userId, pubId: targetPubId }))) {
				throw new ForbiddenError();
			}
			const edge = await updatePubEdge({
				pubEdgeId,
				rank,
				pubIsParent,
				relationType,
				targetPubId,
				externalPublication,
				...(isRetargeted && {
					approvedByTarget: await canApprovePubEdgeWithTargetPubId({
						targetPubId,
						userId,
					}),
				}),
			});
			return { status: 200, body: await toVisibleEdge(edge, userId) };
		}
		throw new ForbiddenError();
	},

	updateApprovedByTarget: async ({ req, body }) => {
		const { pubEdgeId, approvedByTarget } = body;
		const canApproveEdge = await canApprovePubEdge({
			pubEdgeId,
			userId: req.user.id,
		});
		if (canApproveEdge) {
			const edge = await updatePubEdge({
				pubEdgeId,
				approvedByTarget,
			});
			return { status: 200, body: await toVisibleEdge(edge, req.user.id) };
		}
		throw new ForbiddenError();
	},

	remove: async ({ req, body }) => {
		const { pubEdgeId } = body;
		const userId = req.user.id;
		const canDestroyEdge = await canUpdateOrDestroyPubEdge({
			pubEdgeId,
			userId,
		});
		if (canDestroyEdge) {
			await destroyPubEdge(pubEdgeId, userId);
			return { status: 200, body: {} };
		}
		throw new ForbiddenError();
	},
});
