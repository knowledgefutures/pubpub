import type { UserWithPrivateFields } from 'types';

import { Router } from 'express';
import { z } from 'zod';

import { WorkerTask } from 'server/models';
import { isCommunitySessionBy } from 'server/requestLimits';
import { NotFoundError } from 'server/utils/errors';
import { redirectToLogin } from 'server/utils/redirectToLogin';
import { getPrivateExportsClient } from 'server/utils/s3';
import { wrap } from 'server/wrap';
import { ensureUserIsCommunityAdmin } from 'utils/ensureUserIsCommunityAdmin';

import { EXPORT_LIFETIME_MS, exportDownloadPath } from './storage';

export const router = Router();

const PRESIGNED_URL_SECONDS = 15 * 60;

const canDownloadExport = async (task: WorkerTask, user: UserWithPrivateFields) => {
	const input = task.input as { userId?: unknown; communityId?: unknown } | null;
	if (task.type === 'accountExport') {
		return input?.userId === user.id && !isCommunitySessionBy(user.id);
	}
	if (task.type === 'communityExport' && typeof input?.communityId === 'string') {
		return ensureUserIsCommunityAdmin({ user, id: input.communityId }).then(
			() => true,
			() => false,
		);
	}
	return false;
};

router.get(
	'/api/exports/:workerTaskId/download',
	wrap(async (req, res) => {
		res.setHeader('Cache-Control', 'no-store');
		if (!req.user?.id) {
			return redirectToLogin(req, res);
		}
		const client = getPrivateExportsClient();
		const { workerTaskId } = req.params;
		const task =
			client && z.string().uuid().safeParse(workerTaskId).success
				? await WorkerTask.findByPk(workerTaskId)
				: null;
		const key = (task?.input as { key?: unknown } | null)?.key;
		if (
			!client ||
			!task ||
			typeof key !== 'string' ||
			(task.output as unknown) !== exportDownloadPath(task.id) ||
			Date.now() - task.createdAt.getTime() > EXPORT_LIFETIME_MS ||
			!(await canDownloadExport(task, req.user))
		) {
			throw new NotFoundError();
		}
		return res.redirect(await client.getPresignedUrl(`${key}.zip`, PRESIGNED_URL_SECONDS));
	}),
);
