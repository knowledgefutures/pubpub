import type { Request, Response } from 'express';

import { vi } from 'vitest';

import { handleErrors } from '../errors';

it('sends visitors to a custom domain without letting the answer be cached', () => {
	const res = { setHeader: vi.fn(), redirect: vi.fn() };
	handleErrors(
		{ originalUrl: '/pub/a' } as Request,
		res as unknown as Response,
		vi.fn(),
	)(new Error('UseCustomDomain:journal.example.org'));
	expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
	expect(res.redirect).toHaveBeenCalledWith('https://journal.example.org/pub/a');
});
