import { User } from 'server/models';
import { DisposableEmailError } from 'server/utils/disposableEmail';
import { setup, teardown } from 'stubstub';

import { provisionLocalUser } from '../provisionLocalUser';

setup(beforeAll);
teardown(afterAll);

describe('provisionLocalUser', () => {
	it('refuses to create a user with a disposable email address', async () => {
		const id = crypto.randomUUID();
		await expect(
			provisionLocalUser(id, { email: `${id}@knyda.com`, name: 'Throw' }),
		).rejects.toBeInstanceOf(DisposableEmailError);
		expect(await User.findOne({ where: { id } })).toBeNull();
	});

	it('creates a user with an ordinary email address', async () => {
		const id = crypto.randomUUID();
		const user = await provisionLocalUser(id, { email: `${id}@example.org`, name: 'Real' });
		expect(user.id).toEqual(id);
		expect(user.email).toEqual(`${id}@example.org`);
	});
});
