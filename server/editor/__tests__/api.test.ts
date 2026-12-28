import { vi } from 'vitest';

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

describe('/api/editor/embed', () => {
	const fetchMock = vi.fn();

	beforeEach(() => {
		fetchMock.mockImplementation(async () => Response.json({ html_url: 'https://a.example' }));
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	const embed = async (query: Record<string, unknown>) =>
		(await login()).get('/api/editor/embed').query(query);

	it.each([
		'https://gist.github.com/someone/16fd6244f88625c0ea02e044a22d4ac5',
		'https://gist.github.com/someone/16fd6244f88625c0ea02e044a22d4ac5#file-a-js',
		'16fd6244f88625c0ea02e044a22d4ac5',
	])('looks up the gist in %s', async (input) => {
		expect((await embed({ type: 'github', input })).status).toEqual(200);
		expect(fetchMock.mock.calls[0][0]).toEqual(
			'https://api.github.com/gists/16fd6244f88625c0ea02e044a22d4ac5',
		);
	});

	it.each([
		'..',
		'%2e%2e',
		'..\\a',
		'https://gist.github.com/someone/..\\a',
		'https://gist.github.com/someone/',
		['a', 'b'],
		undefined,
	])('refuses %j as a gist', async (input) => {
		expect((await embed({ type: 'github', input })).status).toEqual(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('passes the whole address on as one parameter', async () => {
		const input = 'https://www.youtube.com/watch?v=a&format=xml#b';
		expect((await embed({ type: 'youtube', input })).status).toEqual(200);
		const { searchParams } = new URL(fetchMock.mock.calls[0][0]);
		expect(searchParams.getAll('url')).toEqual([input]);
		expect(searchParams.getAll('format')).toEqual(['json']);
	});
});
