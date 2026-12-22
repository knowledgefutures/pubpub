import { load } from 'cheerio';

import { normalizeResizeUrlsInHtml } from 'utils/images';
import { renderPageHtml, sanitizePageHtml } from 'utils/pageHtml';

const resizeV3Url = (key: string) =>
	`https://resize-v3.pubpub.org/${Buffer.from(JSON.stringify({ key })).toString('base64')}`;

describe('sanitizePageHtml', () => {
	it('keeps ordinary page HTML', () => {
		const html =
			'<div class="a" style="color: red"><a href="http://example.com">b</a><iframe src="https://example.com/c" width="10"></iframe></div>';
		expect(sanitizePageHtml(html)).toEqual(html);
	});

	it('keeps styles, including selectors and media ranges', () => {
		const html = '<style>@media (400px <= width < 600px) { a > b { color: red } }</style>';
		expect(sanitizePageHtml(html)).toEqual(html);
	});

	it.each([
		'<svg><style><img src=x onerror=run()></style></svg>',
		'<svg><style></svg><img src=x onerror=run()></style></svg>',
		'<style></style/><img src=x onerror=run()></style>',
	])('leaves no tags in styles: %s', (html) => {
		const css = sanitizePageHtml(html).match(/<style>(.*)<\/style>/)![1];
		expect(css).not.toMatch(/<[a-z/!?]/i);
	});

	it('gives the same result when applied twice', () => {
		const html =
			'<svg><style><i>a</i> b < c</style></svg><a target="_blank" href="/d?e=f&g=h">i</a>';
		const once = sanitizePageHtml(html);
		expect(sanitizePageHtml(once)).toEqual(once);
	});
});

describe('normalizeResizeUrlsInHtml', () => {
	it('rewrites resize URLs', () => {
		expect(normalizeResizeUrlsInHtml(`<img src="${resizeV3Url('a/b.png')}">`)).toEqual(
			'<img src="https://assets.pubpub.org/a/b.png">',
		);
	});

	it('encodes the asset key', () => {
		const html = `<img src="${resizeV3Url('a.png" onerror="run()')}">`;
		expect(load(normalizeResizeUrlsInHtml(html))('[onerror]').length).toEqual(0);
	});
});

describe('renderPageHtml', () => {
	it('sanitizes HTML that was stored as it is', () => {
		expect(renderPageHtml('<p onclick="run()">a</p><script>run()</script>')).toEqual(
			'<p>a</p>',
		);
	});
});
