import type { NextFunction, Request, Response } from 'express';

import type * as types from 'types';

import { extendZodWithOpenApi } from '@anatine/zod-openapi';
import { initServer } from '@ts-rest/express';
import { z } from 'zod';

import { prepareResource, submitResource } from 'deposit/datacite/deposit';
import { transformPubToResource } from 'deposit/transform/pub';
import { assertValidResource } from 'deposit/validate';
import { canViewCollection } from 'server/collection/permissions';
import { assertCommunityApprovedForDoi } from 'server/doi/permissions';
import { generateDoi } from 'server/doi/queries';
import { assertOwnUploads } from 'server/import/queries';
import { canViewPubEdge } from 'server/pubEdge/permissions';
import { verifyCaptchaPayload } from 'server/utils/captcha';
import { BadRequestError, ForbiddenError, NotFoundError } from 'server/utils/errors';
import { getPubDraftDoc } from 'server/utils/firebaseAdmin';
import { writeDocumentToPubDraft } from 'server/utils/firebaseTools';
import { handleHoneypotTriggered, isHoneypotFilled } from 'server/utils/honeypot';
import { getInitialData } from 'server/utils/initData';
import { contract } from 'utils/api/contract';
import { indexByProperty } from 'utils/arrays';
import { assert, expect } from 'utils/assert';
import { ensureUserIsCommunityAdmin } from 'utils/ensureUserIsCommunityAdmin';
import { createGetRequestIds } from 'utils/getRequestIds';
import { omitKeys } from 'utils/objects';
import { queryMany } from 'utils/query/queryMany';
import { queryOne } from 'utils/query/queryOne';

import { convertFiles, createUploadMiddleware, handleImport } from './import';
import { Pub } from './model';
import { canCreatePub, canDestroyPub, canViewPub, getUpdatablePubFields } from './permissions';
import { createPub, destroyPub, findPub, importToPub, updatePub } from './queries';
import { canViewAllMembers, canViewAllPubs, getPubsById, queryPubIds } from './queryMany';

extendZodWithOpenApi(z);

/** The community admin the request is for, provided the pub belongs to that community */
const ensureUserIsAdminOfPubCommunity = async (
	req: Parameters<typeof ensureUserIsCommunityAdmin>[0],
	pubId: string,
) => {
	const community = await ensureUserIsCommunityAdmin(req);
	const pub = await Pub.findOne({
		where: { id: pubId, communityId: community.id },
		attributes: ['id'],
	});
	if (!pub) {
		throw new NotFoundError();
	}
	return community;
};

const filterAsync = async <T>(items: T[] = [], predicate: (item: T) => Promise<boolean>) => {
	const results = await Promise.all(items.map(predicate));
	return items.filter((_, index) => results[index]);
};

/** Leaves out connected pubs and collections the user can't see */
const withVisibleRelations = async <T extends types.Pub>(
	pub: T,
	userId?: string | null,
): Promise<T> => {
	const [outboundEdges, inboundEdges, collectionPubs] = await Promise.all([
		filterAsync(pub.outboundEdges, (edge) => canViewPubEdge({ edge, userId })),
		filterAsync(pub.inboundEdges, (edge) => canViewPubEdge({ edge, userId })),
		filterAsync(
			pub.collectionPubs,
			async ({ collection }) => !!collection && canViewCollection({ userId, collection }),
		),
	]);
	return { ...pub, outboundEdges, inboundEdges, collectionPubs };
};

/** Upload middleware that only accepts files after `authorize` passes */
const uploadFilesFor =
	(authorize: (req: Request) => Promise<unknown>) =>
	async (req: Request, res: Response, next: NextFunction) => {
		try {
			await authorize(req);
		} catch (err) {
			return next(err);
		}
		return (await createUploadMiddleware())(req, res, next);
	};

type ManyRequestParams = {
	query: Omit<types.PubsQuery, 'communityId'>;
	alreadyFetchedPubIds: string[];
	pubOptions: types.PubGetOptions;
};

const getManyQueryParams = <
	ReqB extends ManyRequestParams,
	A = any,
	B = any,
	C = any,
	D extends Record<string, any> = Record<string, any>,
	R extends Request<A, B, ReqB, C, D> = Request<A, B, ReqB, C, D>,
>(
	req: R,
): ManyRequestParams => {
	const { query, alreadyFetchedPubIds, pubOptions = {} } = req.body;
	const {
		collectionIds,
		excludeCollectionIds,
		excludePubIds,
		isReleased,
		limit = 50,
		offset = 0,
		ordering,
		scopedCollectionId,
		withinPubIds,
		term,
		submissionStatuses,
		relatedUserIds,
	} = query;
	return {
		pubOptions,
		alreadyFetchedPubIds,
		query: {
			collectionIds,
			excludeCollectionIds,
			excludePubIds,
			isReleased,
			limit,
			offset,
			ordering,
			scopedCollectionId,
			withinPubIds,
			term,
			submissionStatuses,
			relatedUserIds,
		},
	};
};
const getRequestIds = createGetRequestIds<{
	communityId?: string;
	collectionId?: string | null;
	pubId?: string;
	createPubToken?: string | null;
}>();

const s = initServer();

export const pubServer = s.router(contract.pub, {
	get: queryOne(Pub, { allowSlug: true }),
	getMany: queryMany(Pub),

	create: async ({ body, req }) => {
		const ids = getRequestIds(body, req.user);
		const { create, collectionIds } = await canCreatePub(ids);
		if (!create) {
			throw new ForbiddenError();
		}
		const createParams = omitKeys(body, ['communityId', 'collectionId', 'createPubToken']);
		const newPub = await createPub(
			{ communityId: ids.communityId, collectionIds, ...createParams },
			ids.userId,
		);
		return { status: 201, body: newPub.toJSON() };
	},
	createFromForm: async ({ body, req }) => {
		if (isHoneypotFilled(body)) {
			if (req.user?.id)
				await handleHoneypotTriggered(req.user.id, 'create-pub', body._honeypot as string, {
					communityId: body.communityId as string | undefined,
				});
			throw new BadRequestError(new Error('Invalid submission.'));
		}
		if (!(await verifyCaptchaPayload(body.altcha))) {
			throw new BadRequestError(new Error('Please complete the verification and try again.'));
		}
		const { altcha: _altcha, _honeypot, ...bodyStripped } = body;
		const ids = getRequestIds(bodyStripped, req.user);
		const { create, collectionIds } = await canCreatePub(ids);
		if (!create) {
			throw new ForbiddenError();
		}
		const createParams = omitKeys(bodyStripped, [
			'communityId',
			'collectionId',
			'createPubToken',
		]);
		const newPub = await createPub(
			{ communityId: ids.communityId, collectionIds, ...createParams },
			ids.userId,
		);
		return { status: 201, body: newPub.toJSON() };
	},
	update: async ({ body, req }) => {
		const { userId, pubId } = getRequestIds(body, req.user);
		const updatableFields = await getUpdatablePubFields({
			userId,
			pubId,
		});
		if (!updatableFields) {
			throw new ForbiddenError();
		}

		const updateResult = await updatePub(req.body, updatableFields, userId);
		return {
			status: 200,
			body: updateResult,
		};
	},
	remove: async ({ body, req }) => {
		const { userId, pubId } = getRequestIds(body, req.user);
		const canDestroy = await canDestroyPub({ userId, pubId });
		if (!canDestroy) {
			throw new ForbiddenError();
		}

		const pub = expect(await Pub.findByPk(pubId));
		if (pub.doi) {
			throw new BadRequestError(new Error('Cannot delete a Pub with an assigned DOI'));
		}

		await destroyPub(pubId, userId);
		return {
			status: 200,
			body: {},
		};
	},
	queryMany: async ({ req }) => {
		const initialData = await getInitialData(req, req.user);
		const { query: queryPartial, alreadyFetchedPubIds, pubOptions } = getManyQueryParams(req);
		const { limit } = queryPartial;
		const pubIds = await queryPubIds({
			...queryPartial,
			communityId: initialData.communityData.id,
			...(!canViewAllPubs(initialData, queryPartial.scopedCollectionId) && {
				visibleToUserId: initialData.loginData.id,
			}),
			...(!canViewAllMembers(initialData, queryPartial.scopedCollectionId) && {
				relatedMemberUserId: initialData.loginData.id,
			}),
		});
		const loadedAllPubs = limit && limit > pubIds.length;
		const idsToFetch = pubIds.filter((id) => !alreadyFetchedPubIds.includes(id));
		const pubs = await getPubsById(idsToFetch, pubOptions).sanitize(initialData);
		const pubsById = indexByProperty(pubs, 'id');
		return {
			status: 200,
			body: {
				pubIds: pubIds.filter((id) => !!pubsById[id] || alreadyFetchedPubIds.includes(id)),
				pubsById,
				loadedAllPubs,
			},
		};
	},
	doi: {
		deposit: async ({ params, req }) => {
			const { pubId } = params;
			const pubFields = await getUpdatablePubFields({ userId: req.user.id, pubId });
			try {
				assert(expect(pubFields).some((f) => f === 'doi'));
			} catch {
				throw new ForbiddenError();
			}
			const pub = expect(await findPub(pubId));
			await assertCommunityApprovedForDoi(pub.communityId);
			const pubDoi =
				pub.doi ??
				(
					await generateDoi(
						{ communityId: pub.communityId, pubId, collectionId: undefined },
						'pub',
					)
				).pub;
			const jsonedPub = pub.toJSON();
			const resource = await transformPubToResource(jsonedPub, expect(jsonedPub.community));
			try {
				assertValidResource(resource);
			} catch (error) {
				return { status: 400, body: { error: (error as Error).message } };
			}
			try {
				const { resourceAst } = await submitResource(pub, resource, expect(pubDoi), {
					pubId,
				});
				return { status: 200, body: resourceAst };
			} catch (error) {
				return { status: 400, body: { error: (error as Error).message } };
			}
		},
		preview: async ({ req, params }) => {
			const { pubId } = params;
			const pubFields = await getUpdatablePubFields({ userId: req.user.id, pubId });
			try {
				assert(expect(pubFields).some((f) => f === 'doi'));
			} catch {
				throw new ForbiddenError();
			}
			const pub = expect(await findPub(pubId));

			const pubDoi =
				pub.doi ??
				(
					await generateDoi(
						{ communityId: pub.communityId, pubId, collectionId: undefined },
						'pub',
					)
				).pub;

			const jsonedPub = pub.toJSON();
			const resource = await transformPubToResource(jsonedPub, expect(jsonedPub.community));
			try {
				assertValidResource(resource);
			} catch (error) {
				return { status: 400, body: { error: (error as Error).message } };
			}
			try {
				const { resourceAst } = await prepareResource(pub, resource, expect(pubDoi));
				return { status: 200, body: resourceAst };
			} catch (error) {
				return { status: 400, body: { error: (error as Error).message } };
			}
		},
	},
	getResource: async ({ req, params }) => {
		const { pubId } = params;
		const pub = await findPub(pubId);
		if (!pub || !(await canViewPub({ userId: req.user?.id, pubId }))) {
			throw new NotFoundError();
		}
		const jsonedPub = await withVisibleRelations(pub.toJSON(), req.user?.id);
		const resource = await transformPubToResource(jsonedPub, expect(jsonedPub.community));
		return { status: 200, body: resource };
	},
	text: {
		get: async ({ req, params }) => {
			await ensureUserIsAdminOfPubCommunity(req, params.pubId);

			const doc = await getPubDraftDoc(params.pubId);

			return { status: 200, body: doc.doc };
		},
		update: async ({ req, params, body }) => {
			await ensureUserIsAdminOfPubCommunity(req, params.pubId);

			await writeDocumentToPubDraft(params.pubId, body.doc, { method: body.method });

			const { doc } = await getPubDraftDoc(params.pubId);

			return { status: 200, body: { doc } };
		},
		importOld: async ({ req, body }) => {
			const community = await ensureUserIsCommunityAdmin(req);
			assertOwnUploads(body.sourceFiles, req.user.id);

			const { collectionId, ...createPubArgs } = body.pub ?? {};

			const pub = await createPub({
				communityId: community.id,
				collectionIds: collectionId ? [collectionId] : undefined,
				...createPubArgs,
			});

			const task = await importToPub({
				pubId: pub.id,
				userId: req.user.id,
				importBody: {
					sourceFiles: body.sourceFiles,
				},
			});

			return { status: 201, body: { doc: task.doc, pub: pub.toJSON() } };
		},
		import: {
			middleware: [uploadFilesFor((req) => ensureUserIsCommunityAdmin(req))],
			handler: async ({ req, body, files }) => {
				const community = await ensureUserIsCommunityAdmin(req);

				const pubCreateParams = omitKeys(body, [
					'files',
					'overrides',
					'attributions',
					'overrideAll',
				]);

				return handleImport({
					// @ts-expect-error shh
					tmpDir: req.tmpDir,
					files: files as Express.Multer.File[],
					communityId: community.id,
					pubCreateParams,
					metadataOptions: {
						attributions: body.attributions,
						overrides: body.overrides,
					},
					userId: req.user.id,
				});
			},
		},
		importToPub: {
			middleware: [
				uploadFilesFor((req) => ensureUserIsAdminOfPubCommunity(req, req.params.pubId)),
			],
			handler: async ({ req, body, files, params }) => {
				await ensureUserIsAdminOfPubCommunity(req, params.pubId);

				return handleImport({
					// @ts-expect-error shh
					tmpDir: req.tmpDir,
					files: files as Express.Multer.File[],
					pubId: params.pubId,
					method: body.method,
					metadataOptions: {
						attributions: body.attributions,
						overrides: body.overrides,
					},
					userId: req.user.id,
				});
			},
		},
		convert: {
			middleware: [uploadFilesFor((req) => ensureUserIsCommunityAdmin(req))],
			handler: async ({ req, files }) => {
				const result = await convertFiles({
					// @ts-expect-error shh
					tmpDir: req.tmpDir,
					files: files as Express.Multer.File[],
				});

				return {
					status: 200,
					body: result,
				};
			},
		},
	},
});
