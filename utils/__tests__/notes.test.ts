import { renderNotesForListing } from 'utils/notes';

const citation = (unstructuredValue: string) =>
	({
		id: unstructuredValue,
		structuredValue: '',
		unstructuredValue,
		fingerprint: unstructuredValue,
	}) as any;

const sort = (values: string[]) =>
	renderNotesForListing({
		citations: values.map(citation),
		footnotes: [],
		citationInlineStyle: 'authorYear',
		renderedStructuredValues: {},
	}).citations.map((note) => note.unstructuredValue);

describe('renderNotesForListing', () => {
	it('sorts citations by their text', () => {
		expect(sort(['<p>Beta</p>', '<b><i>Alpha</i></b>'])).toEqual([
			'<b><i>Alpha</i></b>',
			'<p>Beta</p>',
		]);
	});

	it('sorts long values quickly', () => {
		const start = performance.now();
		sort(['<'.repeat(100_000), 'a']);
		expect(performance.now() - start).toBeLessThan(500);
	});
});
