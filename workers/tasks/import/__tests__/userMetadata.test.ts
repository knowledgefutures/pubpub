import { describe, expect, it } from 'vitest';

import { parseImportMetadata } from '../userMetadata';

describe('parseImportMetadata', () => {
	it('keeps only the fields the importer reads', () => {
		const metadata = parseImportMetadata(`
title: A title
subtitle: A subtitle
date: 2024-01-02
slug: a-slug
author:
  - Ada Lovelace
  - name: Grace Hopper
    affiliation: Navy
csl: /etc/hostname
citation-style: /etc/hostname
bibliography: /etc/hostname
citation-abbreviations: /etc/hostname
header-includes: '<script></script>'
`);
		expect(metadata).toEqual({
			title: 'A title',
			subtitle: 'A subtitle',
			date: '2024-01-02',
			slug: 'a-slug',
			author: ['Ada Lovelace', { name: 'Grace Hopper', affiliation: 'Navy' }],
		});
	});

	it('drops other keys however they are written', () => {
		const inputs = [
			'"csl": /etc/hostname',
			"'bibliography': /etc/hostname",
			'? csl\n: /etc/hostname',
			'{"csl": "/etc/hostname", "citation-abbreviations": "/etc/hostname"}',
			'base: &base\n  csl: /etc/hostname\n<<: *base',
			'--- \ncsl: /etc/hostname\n---\ntitle: second document',
		];
		for (const input of inputs) {
			expect(JSON.stringify(parseImportMetadata(input))).not.toContain('/etc/hostname');
		}
	});

	it('drops fields of the wrong shape', () => {
		expect(
			parseImportMetadata(`
title: [a, b]
author: { name: { nested: x } }
slug: { csl: /etc/hostname }
`),
		).toEqual({});
	});

	it('coerces scalars and wraps a single author', () => {
		expect(parseImportMetadata('title: 1999\nauthors: Ada Lovelace\nslug: true')).toEqual({
			title: '1999',
			authors: ['Ada Lovelace'],
			slug: 'true',
		});
	});

	it('keeps pubMetadata as plain values', () => {
		expect(parseImportMetadata('pubMetadata:\n  volume: 3\n  tags: [a, b]')).toEqual({
			pubMetadata: { volume: '3', tags: ['a', 'b'] },
		});
	});

	it('returns nothing for invalid or oversized input', () => {
		expect(parseImportMetadata('title: [unclosed')).toEqual({});
		expect(parseImportMetadata('- a\n- b')).toEqual({});
		expect(parseImportMetadata(`title: ${'a'.repeat(300 * 1024)}`)).toEqual({});
		expect(
			parseImportMetadata(`a: &a [x]\nb: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]
c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]
d: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c, *c]
title: t`),
		).toEqual({});
	});
});
