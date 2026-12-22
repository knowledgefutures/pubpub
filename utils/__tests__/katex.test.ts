import katex from 'katex';

import { renderToKatexString } from 'utils/katex';

const options = { displayMode: true, throwOnError: false, globalGroup: true };
const mathError = '<div class="parse-error">(math error)</div>';

describe('renderToKatexString', () => {
	it.each([
		'\\frac{a}{b}',
		'\\def\\R{\\mathbb{R}} x \\in \\R',
		'\\newcommand{\\norm}[1]{\\left\\lVert #1 \\right\\rVert} \\norm{x} + \\norm{\\norm{y}}',
		'\\newcommand{\\pair}[2]{(#2, #1, #2)} \\pair{a}{\\pair{b}{c}}',
		'\\def\\swap#1.#2;{#2#1} \\swap a.b;',
		'\\let\\eps=\\varepsilon \\eps + \\eps',
		'\\def\\a{x} \\edef\\b{\\a\\a} \\b \\renewcommand{\\a}{y} \\a',
		'{\\def\\a{x} {\\def\\a{y} \\a} \\a}',
		'\\def\\a{\\a}\\a',
		'\\undefined',
		'\\pmb{x} + \\pmb{\\pmb{\\alpha} \\leq y}',
		'\\renewcommand{\\pmb}[1]{#1} \\pmb{x}',
		`${'\\newcommand{\\x}{x} \\renewcommand{\\x}{y} '.repeat(100)} \\x`,
		'x + '.repeat(2000),
	])('renders formula %# as KaTeX does', (tex) => {
		expect(renderToKatexString(tex, options)).toEqual(katex.renderToString(tex, options));
	});

	const edefs = '\\def\\a{xx}' + '\\edef\\a{\\a\\a}'.repeat(12);
	const expandafters = '\\def\\a{xx}\\expandafter\\def\\expandafter\\a\\expandafter{\\a x}';
	it.each([
		['a long body', `\\def\\a{${'x'.repeat(2000)}}${'\\a'.repeat(50)}`],
		[
			'a long body with \\newcommand',
			`\\newcommand{\\a}{${'x'.repeat(2000)}}${'\\a'.repeat(50)}`,
		],
		['a body built from itself', `${edefs}${'\\a'.repeat(40)}`],
		['a redefined body', `${expandafters}${'\\edef\\a{\\a\\a}'.repeat(12)}${'\\a'.repeat(40)}`],
		['a repeated argument', `\\def\\a#1{${'#1'.repeat(1000)}}\\a{${'x'.repeat(5000)}}`],
		[
			'nested arguments',
			`\\def\\a#1{#1#1#1#1}${'\\a{'.repeat(8)}${'x'.repeat(500)}${'}'.repeat(8)}`,
		],
		['nested bold', `${'\\pmb{'.repeat(5)}${'x'.repeat(9000)}${'}'.repeat(5)}`],
		['too many characters', 'x'.repeat(100_000)],
	])('returns an error for %s', (_, tex) => {
		const start = performance.now();
		expect(renderToKatexString(tex, options)).toEqual(mathError);
		expect(performance.now() - start).toBeLessThan(500);
	});

	it('returns an error for a value that is not a string', () => {
		expect(renderToKatexString(undefined as any, options)).toEqual(mathError);
		expect(renderToKatexString({ length: 1 } as any, options)).toEqual(mathError);
	});
});
