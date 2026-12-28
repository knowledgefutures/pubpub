import { Signup } from 'server/models';
import { login, setup, teardown } from 'stubstub';

setup(beforeAll);
teardown(afterAll);

describe('/api/signup', () => {
	it('does not start a sign-up, which happens at KF Auth', async () => {
		const email = `${crypto.randomUUID()}@example.com`;
		const agent = await login();
		await agent.post('/api/signup').send({ email }).expect(404);
		expect(await Signup.findOne({ where: { email } })).toBeNull();
	});
});
