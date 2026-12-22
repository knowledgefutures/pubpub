import { login, modelize, setup, teardown } from 'stubstub';

const models = modelize`Community community {}`;

setup(beforeAll, async () => {
	await models.resolve();
});

teardown(afterAll);

describe('GET /search', () => {
	it.each([
		'?q=hello',
		'?q[]=hello',
		'?q=a&q=b',
		'?q[a]=b&mode[]=pubs&page[]=2',
	])('renders the page for %s', async (query) => {
		const agent = await login();
		const { text } = await agent
			.get(`/search${query}`)
			.set('Host', `${models.community.subdomain}.pubpub.org`)
			.expect(200);
		expect(text).toContain('</html>');
	});
});
