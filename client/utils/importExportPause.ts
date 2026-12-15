import { ApiFetchError } from './apiFetch';

export const importExportPausedMessage =
	'Importing and exporting are temporarily unavailable while we do maintenance. Your existing content is not affected.';

/** Import, conversion, and export requests get a 503 while they are paused. */
export const isImportExportUnavailableError = (err: unknown) =>
	err instanceof ApiFetchError && err.status === 503;
