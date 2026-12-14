import { initServer } from '@ts-rest/express';

import { exportRouteImplementation } from 'server/export/api';
import { importRouteImplementation } from 'server/import/api';
import { contract } from 'utils/api/contract';

import { getWorkerTask } from './queries';

const s = initServer();

export const workerTaskServer = s.router(contract.workerTask, {
	get: async ({ query, req }) => {
		const workerTaskData = await getWorkerTask(query);
		// Pub exports are started by logged-out readers too
		if (workerTaskData === null || (!req.user?.id && workerTaskData.type !== 'export')) {
			return { status: 404, body: { error: 'WorkerTask not found' } };
		}
		const { id, isProcessing, error, output } = workerTaskData;
		return { status: 201, body: { id, isProcessing, error, output } };
	},
	createImport: importRouteImplementation,
	createExport: exportRouteImplementation,
});
