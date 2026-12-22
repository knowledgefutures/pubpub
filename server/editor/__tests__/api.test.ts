import { login, setup, teardown } from 'stubstub';

setup(beforeAll, async () => {});
teardown(afterAll);

describe('/api/editor/citation-format', () => {
	it('renders citations for signed-out readers', async () => {
		const agent = await login();
		const value = '@book{a,title={A Title}}';
		const { body } = await agent
			.post('/api/editor/citation-format')
			.send({ structuredValues: [value] })
			.expect(200);
		expect(body[value].html).toContain('A Title');
	});

	it.each([
		[undefined],
		['a string'],
		[[{ title: 'an object' }]],
		[Array.from({ length: 101 }, () => 'a')],
	])('refuses a malformed or very long list', async (structuredValues) => {
		const agent = await login();
		await agent.post('/api/editor/citation-format').send({ structuredValues }).expect(400);
	});
});

describe('/api/editor/latex-render', () => {
	it('renders formulas for signed-out readers', async () => {
		const agent = await login();
		const { body } = await agent
			.post('/api/editor/latex-render')
			.send({ value: '\\frac{a}{b}', isBlock: true })
			.expect(200);
		expect(body).toContain('katex-display');
	});
});
