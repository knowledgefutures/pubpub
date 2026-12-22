import { type Request, Router } from 'express';

import { createLoginLimiter, createRateLimiter } from 'server/utils/rateLimiter';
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
	// refused logins only
	login: {
		perEmail: { maxRequests: 10, windowMs: 15 * minute },
		perIp: { maxRequests: 200, windowMs: 15 * minute },
	},
	// looked up while a link is typed, at most every 250 ms
	pubEdgeProposal: {
		perUser: { maxRequests: 200, windowMs: 10 * minute },
		perIp: { maxRequests: 800, windowMs: 10 * minute },
	},
	// each one sends a confirmation email
	subscribe: {
		perUser: { maxRequests: 10, windowMs: 10 * minute },
		perIp: { maxRequests: 60, windowMs: 10 * minute },
	},
	// one request per new citation, and one per edit to an equation; long ones count as several
	editorRender: {
		perUser: { maxRequests: 1000, windowMs: minute },
		perIp: { maxRequests: 2000, windowMs: minute },
		costOf: (req: Request) => Math.ceil(JSON.stringify(req.body ?? {}).length / 1000),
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
	router.post(
		[contract.auth.login.path, contract.auth.loginFromForm.path],
		createLoginLimiter(rateLimits.login),
	);
	router.get(contract.upload.policy.path, createRateLimiter(rateLimits.uploadPolicy));
	router.get(contract.workerTask.get.path, createRateLimiter(rateLimits.workerTask));
	router.get('/api/pubEdgeProposal', createRateLimiter(rateLimits.pubEdgeProposal));
	router.post('/api/subscribe', createRateLimiter(rateLimits.subscribe));
	router.post(
		['/api/editor/citation-format', '/api/editor/latex-render'],
		createRateLimiter(rateLimits.editorRender),
	);
	return router;
};
