import { Signup } from 'server/models';
import { login, setup, teardown } from 'stubstub';

setup(beforeAll);
teardown(afterAll);

describe('/api/signup', () => {
	it('refuses a disposable email address', async () => {
		const email = `${crypto.randomUUID()}@kosave.com`;
		const agent = await login();
		const res = await agent.post('/api/signup').send({ email }).expect(400);
		expect(res.body).toEqual('Please sign up with a permanent email address.');
		expect(await Signup.findOne({ where: { email } })).toBeNull();
	});

	it('refuses subdomains of a disposable domain, in any case', async () => {
		const email = `${crypto.randomUUID()}@Inbox.EUploading.com`;
		const agent = await login();
		await agent.post('/api/signup').send({ email }).expect(400);
		expect(await Signup.findOne({ where: { email: email.toLowerCase() } })).toBeNull();
	});
});
