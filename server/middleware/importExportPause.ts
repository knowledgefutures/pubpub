import { type RequestHandler, Router } from 'express';

import { env } from 'server/env';
import { importExportPausedMessage } from 'server/utils/importExportPause';
import { contract } from 'utils/api/contract';

/** The routes that import, convert, or export documents, or start a task that does. */
export const pausedRoutes = [
	contract.workerTask.createImport,
	contract.workerTask.createExport,
	contract.pub.text.import,
	contract.pub.text.importOld,
	contract.pub.text.importToPub,
	contract.pub.text.convert,
	contract.collection.export,
] as const satisfies readonly { method: 'POST'; path: string }[];

/** Answers 503 on those routes while IMPORT_EXPORT_PAUSED is set, before any upload is read. */
export const importExportPauseGuard = () => {
	const refuse: RequestHandler = (_req, res, next) => {
		if (!env.IMPORT_EXPORT_PAUSED) {
			return next();
		}
		return res.status(503).json({ error: importExportPausedMessage });
	};
	const router = Router();
	for (const route of pausedRoutes) {
		router.post(route.path, refuse);
	}
	return router;
};
