import type { WorkerTask } from 'server/models';
import type { UserWithPrivateFields } from 'types';

import { initServer } from '@ts-rest/express';

import { exportRouteImplementation } from 'server/export/api';
import { importRouteImplementation } from 'server/import/api';
import { canSessionUseCommunity, isCommunitySessionBy } from 'server/requestLimits';
import { contract } from 'utils/api/contract';
import { ensureUserIsCommunityAdmin } from 'utils/ensureUserIsCommunityAdmin';

import { getWorkerTask } from './queries';

const s = initServer();

/** Pub exports are open to all; other tasks to their starter or their community's admins. */
const canReadWorkerTask = async (task: WorkerTask, user?: UserWithPrivateFields) => {
	if (task.type === 'export') {
		return true;
	}
	if (!user?.id) {
		return false;
	}
	const communityId = (task.input as { communityId?: unknown } | null)?.communityId;
	if (task.userId === user.id) {
		if (task.type === 'accountExport') {
			return !isCommunitySessionBy(user.id);
		}
		return (
			typeof communityId !== 'string' || (await canSessionUseCommunity(user.id, communityId))
		);
	}
	if (typeof communityId !== 'string') {
		return false;
	}
	return ensureUserIsCommunityAdmin({ user, id: communityId }).then(
		() => true,
		() => false,
	);
};

export const workerTaskServer = s.router(contract.workerTask, {
	get: async ({ query, req }) => {
		const workerTaskData = await getWorkerTask(query);
		if (workerTaskData === null || !(await canReadWorkerTask(workerTaskData, req.user))) {
			return { status: 404, body: { error: 'WorkerTask not found' } };
		}
		const { id, isProcessing, error, output } = workerTaskData;
		return { status: 201, body: { id, isProcessing, error, output } };
	},
	createImport: importRouteImplementation,
	createExport: exportRouteImplementation,
});
