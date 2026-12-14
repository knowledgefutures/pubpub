import { pandocUtils } from '@pubpub/prosemirror-pandoc';
import { describe, expect, it } from 'vitest';

const { htmlStringToPandocBlocks } = pandocUtils;

describe('HTML fragments read by pandoc', () => {
	it('keeps the text and loads nothing an element points at', () => {
		const source = Buffer.from('<p>loaded</p>').toString('base64');
		const blocks = htmlStringToPandocBlocks(
			`<p>kept</p><iframe src="data:text/html;base64,${source}"></iframe>`,
		);
		const json = JSON.stringify(blocks);
		expect(json).toContain('kept');
		expect(json).not.toContain('loaded');
	});
});
