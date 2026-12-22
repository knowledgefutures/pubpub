import { vi } from 'vitest';

import { login } from 'stubstub';

const { subscribeUser } = vi.hoisted(() => ({ subscribeUser: vi.fn(async () => undefined) }));

vi.mock('server/utils/mailchimp', () => ({ subscribeUser }));

describe('POST /api/subscribe', () => {
	it('takes only the email from the request', async () => {
		const agent = await login();
		await agent
			.post('/api/subscribe')
			.send({ email: 'reader@example.org', list: 'another-list', tags: ['x'] })
			.expect(200);
		expect(subscribeUser.mock.calls).toEqual([['reader@example.org', 'be26e45660', []]]);
	});

	it('refuses something that is not an email', async () => {
		subscribeUser.mockClear();
		const agent = await login();
		await agent
			.post('/api/subscribe')
			.send({ email: { a: 1 } })
			.expect(400);
		expect(subscribeUser).not.toHaveBeenCalled();
	});
});
