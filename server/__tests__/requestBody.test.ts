import { gzipSync } from 'zlib';

import { login, setup, teardown } from 'stubstub';

setup(beforeAll, async () => {});
teardown(afterAll);

describe('request bodies', () => {
	it.each([
		'application/json',
		'application/x-www-form-urlencoded',
	])('refuses a compressed %s body', async (type) => {
		const agent = await login();
		await agent
			.post('/api/health')
			.set('Content-Type', type)
			.set('Content-Encoding', 'gzip')
			.serialize((body) => body as any)
			.send(gzipSync('{}') as any)
			.expect(415);
	});

	it('reads a large JSON body', async () => {
		const agent = await login();
		await agent
			.post('/api/health')
			.send({ text: 'a'.repeat(5_000_000) })
			.expect(200);
	});
});
