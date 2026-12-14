import { vi } from 'vitest';

import { User } from 'server/models';
import { sendPasswordResetEmail } from 'server/utils/email';
import { login, modelize, setup } from 'stubstub';

vi.mock('server/utils/email', async (importOriginal) => ({
	...(await importOriginal<typeof import('server/utils/email')>()),
	sendPasswordResetEmail: vi.fn(),
}));

const models = modelize`
	Community community {}
	User usedReset {}
	User noReset {}
	User pendingReset {}
	User expiredReset {}
	User requester {}
`;

const newPassword = 'a'.repeat(128);
const hour = 1000 * 60 * 60;

setup(beforeAll, async () => {
	await models.resolve();
	await User.update(
		{ resetHash: '', resetHashExpiration: new Date(Date.now() - hour) },
		{ where: { id: models.usedReset.id } },
	);
	await User.update(
		{ resetHash: 'pending-hash', resetHashExpiration: new Date(Date.now() + hour) },
		{ where: { id: models.pendingReset.id } },
	);
	await User.update(
		{ resetHash: 'expired-hash', resetHashExpiration: new Date(Date.now() - hour) },
		{ where: { id: models.expiredReset.id } },
	);
});

const getHash = async (id: string) => (await User.findByPk(id))?.hash;

describe('PUT /api/password-reset', () => {
	it.each([
		['usedReset', ''],
		['noReset', null],
		['noReset', undefined],
	] as const)('rejects a %s user with reset hash %j', async (name, resetHash) => {
		const user = models[name];
		const before = await getHash(user.id);
		const agent = await login();
		await agent
			.put('/api/password-reset')
			.send({ resetHash, slug: user.slug, password: newPassword })
			.expect(500);
		expect(await getHash(user.id)).toEqual(before);
	});

	it('rejects an expired reset hash', async () => {
		const agent = await login();
		await agent
			.put('/api/password-reset')
			.send({
				resetHash: 'expired-hash',
				slug: models.expiredReset.slug,
				password: newPassword,
			})
			.expect(500);
	});

	it('sets the password and clears the hash', async () => {
		const agent = await login();
		const before = await getHash(models.pendingReset.id);
		await agent
			.put('/api/password-reset')
			.send({
				resetHash: 'pending-hash',
				slug: models.pendingReset.slug,
				password: newPassword,
			})
			.expect(200);
		const user = await User.findByPk(models.pendingReset.id);
		expect(user?.hash).not.toEqual(before);
		expect(user?.resetHash).toBeNull();
	});
});

describe('POST /api/password-reset', () => {
	it('links to the platform when the host is not a community', async () => {
		const agent = await login();
		await agent
			.post('/api/password-reset')
			.set('communityhostname', 'example.com')
			.send({ email: models.requester.email })
			.expect(200);
		const { resetUrl } = vi.mocked(sendPasswordResetEmail).mock.calls[0][0];
		expect(resetUrl.startsWith('https://www.pubpub.org/password-reset/')).toBe(true);
	});

	it('links to the community the request came from', async () => {
		const agent = await login();
		const { subdomain } = models.community;
		await agent
			.post('/api/password-reset')
			.set('Host', `${subdomain}.pubpub.org`)
			.send({ email: models.requester.email })
			.expect(200);
		const { resetUrl } = vi.mocked(sendPasswordResetEmail).mock.calls[0][0];
		expect(resetUrl.startsWith(`https://${subdomain}.pubpub.org/password-reset/`)).toBe(true);
	});
});
