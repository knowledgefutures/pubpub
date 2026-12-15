import type { AppRouteImplementation } from '@ts-rest/express';

import type { contract } from 'utils/api/contract';

import { ForbiddenError } from 'server/utils/errors';

import { createImport } from './queries';

export const importRouteImplementation: AppRouteImplementation<
	typeof contract.workerTask.createImport
> = async ({ req, body }) => {
	if (!req.user?.id) {
		throw new ForbiddenError(new Error('Not logged in'));
	}
	const taskData = await createImport(body, req.user.id);
	return { status: 201, body: taskData.id };
};
