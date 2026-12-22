import type { DocJson } from 'types';

import React from 'react';

import { load } from 'cheerio';
import { renderToStaticMarkup } from 'react-dom/server';

import { renderToKatexString } from 'utils/katex';

import { renderStatic } from '../renderStatic';
import { buildSchema } from '../schema';

const schema = buildSchema();

const renderNodes = (content: any[]) => {
	const elements = renderStatic({
		schema,
		doc: { type: 'doc', attrs: { meta: {} }, content } as DocJson,
		noteManager: undefined,
	});
	return renderToStaticMarkup(React.createElement(React.Fragment, null, ...elements));
};

const inParagraph = (node: any) => [{ type: 'paragraph', content: [node] }];
const textWithLink = (href: any) =>
	inParagraph({ type: 'text', text: 'a', marks: [{ type: 'link', attrs: { href } }] });

const markup = '<b>b</b><img src=x onerror=run()>';
const arraySpec = ['img', { src: 'x', dangerouslySetInnerHTML: { __html: 'run()' } }];

describe('renderStatic', () => {
	it.each([
		['equation', inParagraph({ type: 'equation', attrs: { value: 'x', html: markup } })],
		['block_equation', [{ type: 'block_equation', attrs: { value: 'x', html: markup } }]],
		...['image', 'iframe', 'video', 'audio', 'file'].map((type) => [
			type,
			[{ type, attrs: { url: 'https://example.com/a', fileName: 'a', caption: markup } }],
		]),
	] as [string, any[]][])('sanitizes the HTML of a %s', (_, content) => {
		const $ = load(renderNodes(content));
		expect($('b').text()).toEqual('b');
		expect($('[onerror]').length).toEqual(0);
	});

	it('renders math as KaTeX produced it', () => {
		const html = renderToKatexString('\\frac{a}{\\sqrt{b}}', { displayMode: true });
		const $ = load(
			renderNodes([{ type: 'block_equation', attrs: { value: 'x', html, id: 'a' } }]),
		);
		expect($.html($('.katex-display'))).toEqual(load(html)('body').html());
	});

	it('renders the source of an equation as an attribute only', () => {
		const attrs = { value: '</script><i>run()</i>', html: 'x', renderForPandoc: true };
		const $ = load(renderNodes([{ type: 'block_equation', attrs }]));
		expect($('script, i').length).toEqual(0);
		expect($('[data-node-type=math-block]').attr('data-value')).toEqual(attrs.value);
	});

	it.each([
		'https://player.vimeo.com/video/1',
		'data:text/html;charset=utf-8,%3Cblockquote%3E',
	])('embeds %s', (url) => {
		expect(
			load(renderNodes([{ type: 'iframe', attrs: { url } }]))('iframe').attr('src'),
		).toEqual(url);
	});

	it.each([
		'javascript:run()',
		' java\nscript:run()',
		['javascript:run()'],
	])('does not embed %j', (url) => {
		expect(renderNodes([{ type: 'iframe', attrs: { url } }])).not.toContain('run()');
	});

	it('keeps links to pages and email addresses', () => {
		expect(renderNodes(textWithLink('https://example.com/a?b=c'))).toContain(
			'href="https://example.com/a?b=c"',
		);
		expect(renderNodes(textWithLink('mailto:a@example.com'))).toContain('mailto:a@example.com');
	});

	it.each([
		['link', textWithLink('javascript:run()')],
		['image', [{ type: 'image', attrs: { url: 'x', href: 'javascript:run()' } }]],
		['citation', inParagraph({ type: 'citation', attrs: { href: 'javascript:run()' } })],
		['footnote', inParagraph({ type: 'footnote', attrs: { href: 'javascript:run()' } })],
	] as [string, any[]][])('drops other addresses from a %s', (_, content) => {
		const $ = load(renderNodes(content));
		expect($('[href]').length).toEqual(0);
	});

	it('drops other addresses from a file', () => {
		const attrs = { url: 'javascript:run()', fileName: 'a' };
		expect(load(renderNodes([{ type: 'file', attrs }]))('[href]').length).toEqual(0);
	});

	it.each([
		[2, 'h2'],
		['3', 'h3'],
		[9, 'h6'],
		[null, 'h1'],
		['ttp://www.w3.org/1999/xhtml script', 'h1'],
	])('renders a heading of level %j as %s', (level, tagName) => {
		const heading = schema.nodes.heading.create({ level });
		expect((schema.nodes.heading.spec.toDOM!(heading) as any)[0]).toEqual(tagName);
		const $ = load(renderNodes([{ type: 'heading', attrs: { level } }]));
		expect($('body').children().first().prop('tagName').toLowerCase()).toEqual(tagName);
	});

	it('renders list attributes as text', () => {
		const fileHtml = renderNodes([
			{ type: 'file', attrs: { url: 'https://example.com/a', fileName: ['b', markup] } },
		]);
		expect(load(fileHtml)('b, img').length).toEqual(0);
		const citationHtml = renderNodes(
			inParagraph({ type: 'citation', attrs: { customLabel: arraySpec } }),
		);
		expect(load(citationHtml)('img').length).toEqual(0);
	});
});
