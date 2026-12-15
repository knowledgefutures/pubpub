import { env } from 'server/env';

export const importExportPausedMessage =
	'Import and export are paused for maintenance. Please try again later.';

/** Worker task types that IMPORT_EXPORT_PAUSED stops. */
const pausedTaskTypes = new Set(['import', 'export', 'collectionExport']);

export const isTaskTypePaused = (type: string) =>
	env.IMPORT_EXPORT_PAUSED && pausedTaskTypes.has(type);
