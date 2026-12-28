import { login, modelize, setup, teardown } from 'stubstub';

const models = modelize`
	User visitor {}
	User user {}
`;

setup(beforeAll, async () => {
	await models.resolve();
});

teardown(afterAll);

describe('/api/search/users', () => {
	const search = async (q: string, visitor?: any) =>
		(await (await login(visitor)).get('/api/search/users').query({ q }).expect(200)).body.map(
			(result: { id: string }) => result.id,
		);

	it('finds people by email for signed-in users only', async () => {
		const { user, visitor } = models;
		expect(await search(user.email, visitor)).toEqual([user.id]);
		expect(await search(user.email)).toEqual([]);
	});

	it('finds people by their public details for everyone', async () => {
		const { user } = models;
		expect(await search(user.slug)).toEqual([user.id]);
	});
});
