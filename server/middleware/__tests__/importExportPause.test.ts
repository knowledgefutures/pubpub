import express from 'express';
import request from 'supertest';

import { setEnv } from 'server/env';
import { isTaskTypePaused } from 'server/utils/importExportPause';

import { importExportPauseGuard, pausedRoutes } from '../importExportPause';

const app = express();
app.use(importExportPauseGuard());
app.use((_req, res) => {
	res.status(200).json({ reached: true });
});

const pubId = '00000000-0000-0000-0000-000000000000';

/** Each paused route, and a path that matches it. */
const examplePaths: Record<string, string> = {
	'/api/import': '/api/import',
	'/api/export': '/api/export',
	'/api/pubs/text/import': '/api/pubs/text/import',
	'/api/pubs/text/importOld': '/api/pubs/text/importOld',
	'/api/pubs/:pubId/text/import': `/api/pubs/${pubId}/text/import`,
	'/api/pubs/text/convert': '/api/pubs/text/convert',
	'/api/collections/export': '/api/collections/export',
};
const pausedPaths = Object.values(examplePaths);

describe('importExportPauseGuard', () => {
	afterEach(() => {
		setEnv('IMPORT_EXPORT_PAUSED', false);
	});

	it('covers the import, conversion, and export routes', () => {
		expect(pausedRoutes.map((route) => route.path).sort()).toEqual(
			Object.keys(examplePaths).sort(),
		);
	});

	it.each(pausedPaths)('answers 503 to POST %s while paused', async (path) => {
		setEnv('IMPORT_EXPORT_PAUSED', true);
		const res = await request(app).post(path).send({});
		expect(res.status).toBe(503);
		expect(typeof res.body.error).toBe('string');
	});

	it.each(pausedPaths)('lets POST %s through while not paused', async (path) => {
		const res = await request(app).post(path).send({});
		expect(res.status).toBe(200);
	});

	it('lets other routes through while paused', async () => {
		setEnv('IMPORT_EXPORT_PAUSED', true);
		expect((await request(app).get(`/api/workerTasks?workerTaskId=${pubId}`)).status).toBe(200);
		expect((await request(app).post('/api/pubs').send({})).status).toBe(200);
		expect((await request(app).get('/api/export')).status).toBe(200);
	});
});

describe('isTaskTypePaused', () => {
	afterEach(() => {
		setEnv('IMPORT_EXPORT_PAUSED', false);
	});

	it('pauses import and export tasks only while IMPORT_EXPORT_PAUSED is set', () => {
		expect(isTaskTypePaused('import')).toBe(false);
		setEnv('IMPORT_EXPORT_PAUSED', true);
		expect(isTaskTypePaused('import')).toBe(true);
		expect(isTaskTypePaused('export')).toBe(true);
		expect(isTaskTypePaused('collectionExport')).toBe(true);
		expect(isTaskTypePaused('communityExport')).toBe(false);
		expect(isTaskTypePaused('pushToUnderlay')).toBe(false);
	});
});
