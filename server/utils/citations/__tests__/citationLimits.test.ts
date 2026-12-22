import { getStructuredCitations } from '..';

const article = (fields = '') =>
	`@article{doe2020,author={Doe, Jane},title={A Title},journal={J},year={2020}${fields}}`;

const render = async (value: string) => (await getStructuredCitations([value]))[value];

describe('getStructuredCitations', () => {
	it('renders BibTeX, including long abstracts', async () => {
		const { html } = await render(article());
		expect(html).toContain('A Title');
		const withAbstract = await render(article(`,abstract={${'Some words. '.repeat(700)}}`));
		expect(withAbstract.html).toEqual(html);
	});

	it('renders several entries in one value', async () => {
		const { html } = await render(`${article()}\n@book{b,title={Another Title}}`);
		expect(html).toContain('A Title');
		expect(html).toContain('Another Title');
	});

	it.each([
		['nested brackets', `${'[a]'.repeat(60)}x`],
		['a long value', `{${'1'.repeat(60_000)}}`],
		['many entries', `[${'{},'.repeat(3000)}{}]`],
	])('returns %s as typed', async (_, value) => {
		const start = performance.now();
		const { html } = await render(value);
		expect(html).toEqual(`<div>${value}</div>`);
		expect(performance.now() - start).toBeLessThan(1500);
	});

	it.each([
		['spaces', '~'],
		['quotes', '"'],
	])('renders a title with thousands of %s', async (_, character) => {
		const start = performance.now();
		const { html } = await render(`@book{a,title={A${character.repeat(9900)}B}}`);
		expect(html).toContain('csl-entry');
		expect(performance.now() - start).toBeLessThan(400);
	});

	it('lets other work run between values', async () => {
		let turns = 0;
		const interval = setInterval(() => {
			turns += 1;
		}, 0);
		await getStructuredCitations(Array.from({ length: 50 }, (_, i) => article(`,note={${i}}`)));
		clearInterval(interval);
		expect(turns).toBeGreaterThan(10);
	});
});
