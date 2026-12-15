import { Router } from 'express';

import { createRateLimiter } from 'server/utils/rateLimiter';
import { contract } from 'utils/api/contract';

const minute = 60 * 1000;

/** Per process, set well above what the client sends. */
export const rateLimits = {
	// one bucket for every route that converts documents
	conversion: {
		perUser: { maxRequests: 30, windowMs: 10 * minute },
		perIp: { maxRequests: 120, windowMs: 10 * minute },
	},
	// one policy per uploaded file, and an import takes up to 200 files
	uploadPolicy: {
		perUser: { maxRequests: 600, windowMs: 10 * minute },
		perIp: { maxRequests: 2000, windowMs: 10 * minute },
	},
	// the client polls a running task every 1 to 3 seconds
	workerTask: {
		perUser: { maxRequests: 300, windowMs: minute },
		perIp: { maxRequests: 1200, windowMs: minute },
	},
};

export const conversionRoutes = [
	contract.workerTask.createImport,
	contract.pub.text.import,
	contract.pub.text.importOld,
	contract.pub.text.importToPub,
	contract.pub.text.convert,
] as const satisfies readonly { method: 'POST'; path: string }[];

export const rateLimitMiddleware = () => {
	const router = Router();
	const conversion = createRateLimiter(rateLimits.conversion);
	for (const route of conversionRoutes) {
		router.post(route.path, conversion);
	}
	router.get(contract.upload.policy.path, createRateLimiter(rateLimits.uploadPolicy));
	router.get(contract.workerTask.get.path, createRateLimiter(rateLimits.workerTask));
	return router;
};
