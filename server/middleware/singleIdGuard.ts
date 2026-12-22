import type { RequestHandler } from 'express';

import { BadRequestError } from 'server/utils/errors';

const isIdField = (key: string) => key === 'id' || key.endsWith('Id');

const assertSingleIds = (fields: unknown) => {
	for (const [key, value] of Object.entries(fields ?? {})) {
		if (isIdField(key) && value != null && typeof value !== 'string') {
			throw new BadRequestError(new Error(`${key} must be a string`));
		}
	}
};

/** Answers 400 unless every top-level `id` or `...Id` in the body and query is one string. */
export const singleIdGuard = (): RequestHandler => (req, _res, next) => {
	try {
		assertSingleIds(req.body);
		assertSingleIds(req.query);
		return next();
	} catch (err) {
		return next(err);
	}
};
