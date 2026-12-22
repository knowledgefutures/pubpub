import { load } from 'cheerio';

import { getStructuredCitations } from '../structuredCitations';

describe('getStructuredCitations', () => {
	it('shows a value that is not a citation as text', async () => {
		const value = '<img src=x onerror=run()>';
		const { [value]: citation } = await getStructuredCitations([value]);
		const $ = load(citation.html);
		expect($('img').length).toEqual(0);
		expect($('div').text()).toEqual(value);
	});
});
