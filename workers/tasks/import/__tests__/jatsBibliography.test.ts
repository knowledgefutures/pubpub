import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

import { jatsToBibtex } from '../jatsBibliography';

const fixture = (name: string) => fs.readFileSync(path.join(__dirname, 'fixtures', name));

const article = (refs: string, before = '') =>
	`<?xml version="1.0"?>${before}<article><back><ref-list>${refs}</ref-list></back></article>`;

const journalRef = (inner: string) =>
	`<ref id="a"><element-citation publication-type="journal">${inner}</element-citation></ref>`;

describe('jatsToBibtex', () => {
	// references.bib is what xsltproc made of references.xml with the stylesheet this replaced.
	it('writes what the stylesheet wrote', () => {
		expect(jatsToBibtex(fixture('references.xml'))).toBe(
			fixture('references.bib').toString('utf8'),
		);
	});

	it('reads the month from its number attribute', () => {
		const months = ['1', '12', ' 3 ', '1e1', '0', '13', 'x'].map(
			(number) => `<month number="${number}"/>`,
		);
		expect(jatsToBibtex(Buffer.from(article(journalRef(months.join('')))))).toBe(
			'@article{\n a,\n' +
				['jan', 'dec', 'mar', 'oct', '  ', '', '']
					.map((month) => ` month = {${month}},\n`)
					.join('') +
				'}',
		);
	});

	it('reads UTF-16 and Latin-1 files', () => {
		const xml = article(journalRef('<article-title>café 漢</article-title>'));
		const expected = '@article{\n a,\n title = {café 漢},\n}';
		const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);
		expect(jatsToBibtex(utf16)).toBe(expected);
		const latin1 = Buffer.from(
			xml
				.replace('<?xml version="1.0"?>', '<?xml version="1.0" encoding="ISO-8859-1"?>')
				.replace(' 漢', ''),
			'latin1',
		);
		expect(jatsToBibtex(latin1)).toBe(expected.replace(' 漢', ''));
	});

	it('takes nothing from a namespaced article or one that is not the root', () => {
		const refs = '<ref id="a"><mixed-citation>x</mixed-citation></ref>';
		expect(
			jatsToBibtex(
				Buffer.from(
					`<article xmlns="urn:x"><back><ref-list>${refs}</ref-list></back></article>`,
				),
			),
		).toBe('');
		expect(jatsToBibtex(Buffer.from(`<set>${article(refs).slice(21)}</set>`))).toBe('');
	});

	it('refuses a document that declares entities, in any encoding', () => {
		const doctype = `<!DOCTYPE article [<!ENTITY file SYSTEM "file://${__filename}"><!ENTITY text "declared">]>`;
		for (const title of ['&file;', '&text;', 'unused']) {
			const xml = article(journalRef(`<article-title>${title}</article-title>`), doctype);
			expect(() => jatsToBibtex(Buffer.from(xml))).toThrow('not supported');
			const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);
			expect(() => jatsToBibtex(utf16)).toThrow('not supported');
		}
	});

	it('drops an entity only the DTD defines', () => {
		const doctype =
			'<!DOCTYPE article PUBLIC "-//NLM//DTD JATS" "JATS-journalpublishing1.dtd">';
		const xml = article(
			journalRef('<article-title>A&nbsp;B&mdash;C &amp; D&constructor;</article-title>'),
			doctype,
		);
		expect(jatsToBibtex(Buffer.from(xml))).toBe('@article{\n a,\n title = {ABC & D},\n}');
	});

	it('leaves an include element as an element', () => {
		const xml = `<article xmlns:xi="http://www.w3.org/2001/XInclude"><back><ref-list><ref id="a"><mixed-citation><xi:include href="file://${__filename}" parse="text"/></mixed-citation></ref></ref-list></back></article>`;
		expect(jatsToBibtex(Buffer.from(xml))).toBe('@misc{\n a,\n}');
	});

	it('refuses what is not XML, nested too deeply, or in an unknown encoding', () => {
		expect(() => jatsToBibtex(Buffer.from('x;id #'))).toThrow();
		const deep = article(`<ref>${'<a>'.repeat(5000)}${'</a>'.repeat(5000)}</ref>`);
		expect(() => jatsToBibtex(Buffer.from(deep))).toThrow('nested too deeply');
		expect(() =>
			jatsToBibtex(Buffer.from('<?xml version="1.0" encoding="x-made-up"?><article/>')),
		).toThrow('Unsupported XML encoding');
	});
});
