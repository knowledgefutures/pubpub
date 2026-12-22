import { renderNoteHtml } from '../noteHtml';

describe('renderNoteHtml', () => {
	it('links addresses and keeps formatting', () => {
		expect(renderNoteHtml('<i>a</i>\nhttps://example.com')).toEqual(
			'<i>a</i><a href="https://example.com">https://example.com</a>',
		);
	});

	it.each([
		'</style x>',
		'a</p b>',
		'<!-- a',
		'<a title="</',
	])('renders %s without failing', (html) => {
		expect(() => renderNoteHtml(html)).not.toThrow();
	});
});
