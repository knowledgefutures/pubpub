import { conversionErrorMessage, isConversionErrorCode } from 'converter/protocol';

/** What a failed task stores; import and export errors reach users, so theirs are fixed messages. */
export const storedTaskError = (type: string, error: unknown) => {
	const message = (error as Error)?.message ? (error as Error).message : error;
	if (type !== 'import' && type !== 'export') {
		return message;
	}
	return conversionErrorMessage(isConversionErrorCode(message) ? message : 'conversion_failed');
};
