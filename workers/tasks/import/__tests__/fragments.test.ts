import { pandocUtils } from '@pubpub/prosemirror-pandoc';
import { describe, expect, it } from 'vitest';

import { createFragments } from '../fragments';
// Sets the pandoc API version the rules emit.
import '../rules';

const html = [
	'<p>Hello <em>world</em></p>',
	'<div><p>one</p><p>two <a href="https://example.com">link</a></p></div>',
	'<span>inline <strong>bold</strong> and <code>code</code></span>',
	'<table><tr><td>cell</td></tr></table>',
	'',
];

describe('createFragments', () => {
	it('converts fragments as the library would', async () => {
		const inlines = pandocUtils.htmlStringToPandocInline('<em>an</em> image caption');
		const blocks = pandocUtils.htmlStringToPandocBlocks('<p>a <strong>note</strong></p>');
		const fragments = createFragments();
		await fragments.prepare([
			...html.map((content) => ({ type: 'RawBlock', format: 'html', content })),
			...html.map((content) => ({ type: 'RawInline', format: 'html', content })),
			{ type: 'Image', content: inlines, target: { url: 'x.png' } },
			{ type: 'Cite', content: inlines, citations: [] },
			{ type: 'Note', content: blocks },
		]);
		for (const content of html) {
			expect(fragments.htmlToBlocks(content)).toEqual(
				pandocUtils.htmlStringToPandocBlocks(content),
			);
			expect(fragments.htmlToInlines(content)).toEqual(
				pandocUtils.htmlStringToPandocInline(content),
			);
		}
		expect(fragments.inlinesToHtml(inlines)).toEqual(
			pandocUtils.pandocInlineToHtmlString(inlines),
		);
		expect(fragments.inlinesToPlain(inlines)).toEqual(
			pandocUtils.pandocInlineToPlainString(inlines),
		);
		expect(fragments.blocksToHtml(blocks)).toEqual(
			pandocUtils.pandocBlocksToHtmlString(blocks),
		);
		expect(fragments.inlinesToHtml([])).toEqual('');
		expect(fragments.inlinesToHtml(inlines)).toContain('<em>an</em>');
		expect(fragments.inlinesToPlain(inlines)).toBe('an image caption');
	});

	it('converts what lookups missed when asked', async () => {
		const fragments = createFragments();
		expect(fragments.htmlToBlocks('<p>later</p>')).toEqual([]);
		expect(await fragments.convertMissing()).toBe(true);
		expect(fragments.htmlToBlocks('<p>later</p>')).toEqual(
			pandocUtils.htmlStringToPandocBlocks('<p>later</p>'),
		);
		expect(await fragments.convertMissing()).toBe(false);
	});

	it('also converts fragments found inside converted HTML', async () => {
		const fragments = createFragments();
		await fragments.prepare([
			{ type: 'RawBlock', format: 'html', content: '<div><video src="v.mp4"></video></div>' },
		]);
		const nested = fragments
			.htmlToBlocks('<div><video src="v.mp4"></video></div>')
			.flatMap((block: any) => block.content ?? [])
			.filter((node: any) => node.type === 'RawBlock' || node.type === 'RawInline');
		for (const node of nested) {
			expect(fragments.htmlToBlocks(node.content)).toEqual(
				pandocUtils.htmlStringToPandocBlocks(node.content),
			);
		}
	});

	it('returns empty results for fragments it was not asked to prepare', () => {
		const fragments = createFragments();
		expect(fragments.htmlToBlocks('<p>unseen</p>')).toEqual([]);
		expect(fragments.blocksToHtml([{ type: 'Para', content: [] }] as any)).toEqual('');
	});
});
