import { vi } from 'vitest';

import { sendServicesInquiryEmail } from 'server/utils/email/communityServices';
import { login, modelize, setup } from 'stubstub';

vi.mock('server/utils/email/communityServices', () => ({
	sendServicesInquiryEmail: vi.fn(),
}));

const models = modelize`
	User user {}
`;

setup(beforeAll, async () => {
	await models.resolve();
});

const body = { contactEmail: 'a@example.com', selections: '', additionalDetails: '' };

describe('POST /api/communityServices', () => {
	it('requires login', async () => {
		const agent = await login();
		await agent.post('/api/communityServices').send(body).expect(403);
		expect(sendServicesInquiryEmail).not.toHaveBeenCalled();
	});

	it('sends the inquiry for logged-in users', async () => {
		const agent = await login(models.user);
		await agent.post('/api/communityServices').send(body).expect(201);
		expect(sendServicesInquiryEmail).toHaveBeenCalledOnce();
	});
});
