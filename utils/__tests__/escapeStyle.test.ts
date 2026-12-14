import { escapeStyleContent } from 'utils/escapeStyle';

describe('escapeStyleContent', () => {
	it('leaves ordinary css alone', () => {
		const css = '.a > .b { content: "</div>"; color: red; }';
		expect(escapeStyleContent(css)).toBe(css);
	});

	it('escapes closing style tags in any case', () => {
		expect(escapeStyleContent('a{}</style><script>x()</script>')).toBe(
			'a{}<\\/style><script>x()</script>',
		);
		expect(escapeStyleContent('</STYLE ></StYlE>')).toBe('<\\/STYLE ><\\/StYlE>');
	});
});
