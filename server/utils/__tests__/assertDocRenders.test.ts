import { assertDocRenders } from '../assertDocRenders';

const paragraph = (...content: any[]) => ({ type: 'paragraph', content });
const text = (value: string, marks?: any[]) => ({ type: 'text', text: value, marks });
const doc = (...content: any[]) => ({ type: 'doc', attrs: { meta: {} }, content }) as any;

const nested = (depth: number) => {
	let node: any = paragraph(text('a'));
	for (let i = 0; i < depth; i++) {
		node = { type: 'blockquote', content: [node] };
	}
	return doc(node);
};

describe('assertDocRenders', () => {
	it.each([
		['nothing', undefined],
		['an empty object', {}],
		[
			'marks',
			doc(
				paragraph(
					text('a', [
						{ type: 'strong' },
						{ type: 'link', attrs: { href: 'https://a.org' } },
					]),
				),
			),
		],
		[
			'a citation',
			doc(
				paragraph({
					type: 'citation',
					attrs: { id: 'a', value: '@book{a}', unstructuredValue: 'b' },
				}),
			),
		],
		['a footnote', doc(paragraph({ type: 'footnote', attrs: { id: 'a', value: 'b' } }))],
		[
			'formulas',
			doc(paragraph({ type: 'math_inline', content: [text('x')] }), {
				type: 'math_display',
				content: [text('x')],
			}),
		],
		[
			'an image',
			doc({ type: 'image', attrs: { id: 'a', url: 'https://assets.pubpub.org/a.png' } }),
		],
		['code', doc({ type: 'code_block', attrs: { lang: 'js' }, content: [text('let a = 1;')] })],
		[
			'a file',
			doc({
				type: 'file',
				attrs: { id: 'a', url: 'https://assets.pubpub.org/a.pdf', fileName: 'a.pdf' },
			}),
		],
		['nested quotes', nested(50)],
	])('accepts %s', (_, content) => {
		expect(() => assertDocRenders(content as any)).not.toThrow();
	});

	it.each([
		['an unknown node', { type: 'nope' }],
		['a string', 'text'],
		['very deep nesting', nested(1500)],
		['very long text', doc(paragraph(text('a'.repeat(600_000))))],
	])('refuses %s', (_, content) => {
		expect(() => assertDocRenders(content as any)).toThrow();
	});
});
