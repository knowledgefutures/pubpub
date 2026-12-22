import { load } from 'cheerio';

import { renderToKatexString } from 'utils/katex';
import { escapeHtml, sanitizeRichHtml, sanitizeTitleHtml } from 'utils/sanitizeHtml';

const formulas = [
	'x^2 + y_1',
	'\\frac{a}{b} \\cdot \\sqrt[3]{x} \\overline{abc}',
	'\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}',
	'\\begin{array}{|c|c|} \\hline a & b \\\\ \\hdashline c & d \\end{array}',
	'\\cancel{x} \\xrightarrow[below]{above} \\widehat{xyz} \\underbrace{a+b}_{n}',
	'\\color{red}{x} \\boxed{y} \\colorbox{aqua}{$z$} \\fcolorbox{red}{blue}{q}',
	'\\sum_{i=0}^n \\int_a^b f(x)\\,dx \\tag{1}',
	'a < b \\text{ & "quoted"} \\lim_{x \\to 0} \\mathbb{R} \\Big( x \\Big)',
	'\\undefinedcommand',
];

describe('sanitizeRichHtml', () => {
	it.each(formulas)('leaves rendered math as it is: %s', (formula) => {
		const html = renderToKatexString(formula, { displayMode: true, throwOnError: false });
		expect(load(sanitizeRichHtml(html)).html()).toEqual(load(html).html());
	});

	it('keeps formatting, links, and images', () => {
		const html =
			'<p class="a"><strong>A</strong> <em>b</em> <a href="https://example.com" target="_blank">c</a></p><img src="https://assets.pubpub.org/a.png" alt="d" />';
		expect(sanitizeRichHtml(html)).toEqual(html);
	});

	it.each([
		'<img src=x onerror=run()>',
		'<svg onload=run()></svg>',
		'<svg><style><img src=x onerror=run()></style></svg>',
		'<math><annotation encoding="text/html"><img src=x onerror=run()></annotation></math>',
		'<script>run()</script>',
		'<iframe srcdoc="<script>run()</script>"></iframe>',
		'<a href="java\tscript:run()">a</a>',
		'<a href="JaVaScRiPt:run()">a</a>',
	])('removes what is not formatting: %s', (html) => {
		expect(sanitizeRichHtml(html)).not.toMatch(/run\(\)/);
	});

	it('returns an empty string for anything but a string', () => {
		expect(sanitizeRichHtml(null)).toEqual('');
		expect(sanitizeRichHtml(['<b>a</b>'])).toEqual('');
	});
});

describe('sanitizeTitleHtml', () => {
	it('keeps inline formatting without attributes', () => {
		expect(
			sanitizeTitleHtml('<i class="a">A</i> <b>b</b>H<sub>2</sub>O<img src=x onerror=run()>'),
		).toEqual('<i>A</i> <b>b</b>H<sub>2</sub>O');
	});
});

describe('escapeHtml', () => {
	it('escapes markup and quotes', () => {
		expect(escapeHtml(`<a href="b">c & 'd'</a>`)).toEqual(
			'&lt;a href=&quot;b&quot;&gt;c &amp; &#39;d&#39;&lt;/a&gt;',
		);
		expect(escapeHtml(null)).toEqual('');
	});
});
