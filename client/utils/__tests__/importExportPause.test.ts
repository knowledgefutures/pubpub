import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiFetchError, apiFetch } from '../apiFetch';
import { isImportExportUnavailableError } from '../importExportPause';

const respondWith = (status: number, body: string) => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response(body, { status })),
	);
};

const rejectionOf = (promise: Promise<unknown>) =>
	promise.then(
		() => {
			throw new Error('Expected the request to fail');
		},
		(err) => err,
	);

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('apiFetch errors for paused import and export', () => {
	it('treats a plain-text 503 as unavailable', async () => {
		respondWith(503, 'Temporarily disabled');
		const err = await rejectionOf(apiFetch('/api/export', { method: 'POST' }));
		expect(err).toBeInstanceOf(ApiFetchError);
		expect(err.status).toBe(503);
		expect(isImportExportUnavailableError(err)).toBe(true);
	});

	it('treats a JSON 503 as unavailable', async () => {
		respondWith(503, JSON.stringify({ error: 'Temporarily disabled' }));
		const err = await rejectionOf(apiFetch('/api/workerTasks?workerTaskId=x'));
		expect(isImportExportUnavailableError(err)).toBe(true);
		expect(err.message).toBe('Temporarily disabled');
	});

	it('still throws the parsed body for other JSON errors', async () => {
		respondWith(404, JSON.stringify({ error: 'WorkerTask not found' }));
		const err = await rejectionOf(apiFetch('/api/workerTasks?workerTaskId=x'));
		expect(err).toEqual({ error: 'WorkerTask not found' });
		expect(isImportExportUnavailableError(err)).toBe(false);
	});

	it('gives a non-JSON failure a status instead of a parse error', async () => {
		respondWith(502, '<html>Bad gateway</html>');
		const err = await rejectionOf(apiFetch('/api/import', { method: 'POST' }));
		expect(err).toBeInstanceOf(ApiFetchError);
		expect(err.status).toBe(502);
		expect(isImportExportUnavailableError(err)).toBe(false);
	});
});
