import { vi } from 'vitest';

import { login, modelize, setup } from 'stubstub';

const models = modelize`
	User user {}
`;

setup(beforeAll, async () => {
	await models.resolve();
});

describe('GET /api/pubEdgeProposal', () => {
	it('requires login', async () => {
		const agent = await login();
		await agent
			.get(`/api/pubEdgeProposal?object=${encodeURIComponent('https://example.com/')}`)
			.expect(403);
	});

	it('does not fetch internal addresses', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const agent = await login(models.user);
		const { body } = await agent
			.get(`/api/pubEdgeProposal?object=${encodeURIComponent('http://127.0.0.1:1/')}`)
			.expect(200);
		expect(body).toBeNull();
		expect(fetchSpy).not.toHaveBeenCalled();
		fetchSpy.mockRestore();
	});
});
