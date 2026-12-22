import { vi } from 'vitest';

import { User } from 'server/models';
import { modelize, setup, teardown } from 'stubstub';

import { handleUserUpdated } from '../webhookHandlers';

const { deleteSessionsForUser } = vi.hoisted(() => ({ deleteSessionsForUser: vi.fn() }));
vi.mock('server/utils/session', async (importOriginal) => ({
	...(await importOriginal<typeof import('server/utils/session')>()),
	deleteSessionsForUser,
}));

const models = modelize`
	User superadmin {
		isSuperAdmin: true
	}
	User user {}
`;

setup(beforeAll, async () => {
	await models.resolve();
});

teardown(afterAll);

const isSuperAdminAfter = async (user: User, data: Record<string, unknown>) => {
	const res = { status: () => res, json: () => res };
	await handleUserUpdated({ userId: user.id, ...data }, res);
	return (await User.findByPk(user.id))!.isSuperAdmin;
};

describe('user.updated', () => {
	it('takes superadmin away when the role is sent and is not admin', async () => {
		const { superadmin } = models;
		expect(await isSuperAdminAfter(superadmin, { givenName: 'A' })).toBe(true);
		expect(await isSuperAdminAfter(superadmin, { role: 'admin' })).toBe(true);
		expect(await isSuperAdminAfter(superadmin, { role: null })).toBe(false);
	});

	it('ends the sessions stored under an old email address', async () => {
		const { user } = models;
		const oldEmail = user.email;
		await isSuperAdminAfter(user, { email: oldEmail, givenName: 'A' });
		expect(deleteSessionsForUser).not.toHaveBeenCalled();
		await isSuperAdminAfter(user, { email: `New-${oldEmail}` });
		expect(deleteSessionsForUser.mock.calls).toEqual([[oldEmail]]);
		expect((await User.findByPk(user.id))!.email).toBe(`new-${oldEmail}`.toLowerCase());
	});

	it('never grants superadmin', async () => {
		expect(await isSuperAdminAfter(models.user, { role: 'admin' })).toBeFalsy();
	});
});
