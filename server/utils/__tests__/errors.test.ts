import express from 'express';
import request from 'supertest';

import { BadRequestError, errorMiddleware } from '../errors';

describe('errorMiddleware', () => {
	it('sends messages as plain text', async () => {
		const app = express();
		app.get('/', () => {
			throw new BadRequestError(new Error('<b>a</b>'));
		});
		app.use(errorMiddleware);
		const { headers, text } = await request(app).get('/').expect(400);
		expect(headers['content-type']).toContain('text/plain');
		expect(text).toEqual('HTTP Error 400: <b>a</b>');
	});
});
