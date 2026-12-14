/**
 * The reference list of a JATS article as BibTeX, for pandoc to read.
 *
 * The document is only ever parsed here, as text: nothing is loaded from disk
 * or the network on its behalf. A DTD is never read, so an entity it would have
 * defined gives nothing, and a document that declares its own is refused.
 */
import { SaxesParser } from 'saxes';

type Element = {
	kind: 'element';
	name: string;
	attributes: Record<string, string>;
	children: Node[];
	parent: Element | null;
};
type Text = { kind: 'text'; value: string };
/** A comment or processing instruction: it says nothing, but it counts among its siblings. */
type Silent = { kind: 'silent' };
type Node = Element | Text | Silent;

type Mode = 'default' | 'book' | 'inbook' | 'name' | 'markup';
type Rule = (element: Element, position: number, last: number) => string;

const MAX_DEPTH = 256;

const PREDEFINED = new Map([
	['amp', '&'],
	['lt', '<'],
	['gt', '>'],
	['quot', '"'],
	['apos', "'"],
]);
const entities = new Proxy<Record<string, string>>(
	{},
	{ get: (_, name: string) => PREDEFINED.get(name) ?? '' },
);

const decode = (file: Buffer): string => {
	if (file[0] === 0xff && file[1] === 0xfe) {
		return new TextDecoder('utf-16le').decode(file);
	}
	if (file[0] === 0xfe && file[1] === 0xff) {
		return new TextDecoder('utf-16be').decode(file);
	}
	const declared = /^<\?xml[^>]*\bencoding\s*=\s*["']([\w.-]+)["']/i.exec(
		file.subarray(0, 200).toString('latin1'),
	)?.[1];
	try {
		return new TextDecoder(declared ?? 'utf-8').decode(file);
	} catch {
		throw new Error(`Unsupported XML encoding: ${declared}`);
	}
};

const parse = (xml: string): Element => {
	const document: Element = {
		kind: 'element',
		name: '#document',
		attributes: {},
		children: [],
		parent: null,
	};
	let current = document;
	let depth = 0;
	// Names are matched as XSLT 1.0 matches them: only an element or attribute in no namespace.
	const parser = new SaxesParser({ xmlns: true });
	const addText = (value: string) => {
		const previous = current.children[current.children.length - 1];
		if (previous?.kind === 'text') {
			previous.value += value;
		} else {
			current.children.push({ kind: 'text', value });
		}
	};
	parser.ENTITIES = entities;
	parser.on('error', (error) => {
		throw error;
	});
	parser.on('doctype', (doctype) => {
		if (/<!ENTITY/i.test(doctype)) {
			throw new Error('XML entity declarations are not supported');
		}
	});
	parser.on('opentag', (tag) => {
		depth += 1;
		if (depth > MAX_DEPTH) {
			throw new Error('XML is nested too deeply');
		}
		const attributes: Record<string, string> = {};
		for (const attribute of Object.values(tag.attributes)) {
			if (attribute.uri === '') {
				attributes[attribute.local] = attribute.value;
			}
		}
		const element: Element = {
			kind: 'element',
			name: tag.uri === '' ? tag.local : `{${tag.uri}}${tag.local}`,
			attributes,
			children: [],
			parent: current,
		};
		current.children.push(element);
		current = element;
	});
	parser.on('closetag', () => {
		depth -= 1;
		current = current.parent!;
	});
	parser.on('text', (value) => {
		if (current !== document) {
			addText(value);
		}
	});
	parser.on('cdata', addText);
	parser.on('comment', () => current.children.push({ kind: 'silent' }));
	parser.on('processinginstruction', () => current.children.push({ kind: 'silent' }));
	parser.write(xml).close();
	return document;
};

const isElement = (node: Node): node is Element => node.kind === 'element';

const childrenNamed = (element: Element | null, ...names: string[]) =>
	(element?.children ?? []).filter(
		(node): node is Element => isElement(node) && names.includes(node.name),
	);

/** An element's text: everything written inside it, markup taken off. */
const textOf = (node: Node | undefined): string => {
	if (!node || node.kind === 'silent') {
		return '';
	}
	if (node.kind === 'text') {
		return node.value;
	}
	return node.children.map(textOf).join('');
};

const item = (key: string, value: string) => ` ${key} = {${value}},\n`;
const idItem = (value: string) => `\n ${value},\n`;

const MONTHS = '  janfebmaraprmayjunjulaugsepoctnovdec';

/** A number as libxml reads one: digits with an optional sign, fraction and exponent; anything else is not a number. */
const toNumber = (value: string | undefined) => {
	const [, mantissa, exponent] =
		/^[ \t\r\n]*(-?(?:\d+(?:\.\d*)?|\.\d+))(?:[eE]([-+]?\d*))?[ \t\r\n]*$/.exec(value ?? '') ??
		[];
	if (mantissa === undefined) {
		return NaN;
	}
	return Number(`${mantissa}e${/\d/.test(exponent ?? '') ? exponent : '0'}`);
};

/** XPath's substring(): positions count from one, and both ends are rounded. */
const substring = (value: string, start: number, length: number) => {
	const from = Math.floor(start + 0.5);
	const to = from + Math.floor(length + 0.5);
	if (Number.isNaN(from) || Number.isNaN(to)) {
		return '';
	}
	return [...value].filter((_, index) => index + 1 >= from && index + 1 < to).join('');
};

const isPersonGroup = (element: Element) =>
	element.name === 'person-group' &&
	['author', 'editor', 'translator'].includes(element.attributes['person-group-type']);

const isDoi = (element: Element) =>
	element.name === 'pub-id' && element.attributes['pub-id-type'] === 'doi';

const select = (element: Element, mode: Mode, ...names: string[]) =>
	apply(childrenNamed(element, ...names), mode);

const people = (element: Element, type: string) =>
	apply(
		childrenNamed(element, 'person-group').filter(
			(group) => group.attributes['person-group-type'] === type,
		),
	);

const contributors = (element: Element) =>
	people(element, 'author') +
	people(element, 'editor') +
	people(element, 'translator') +
	select(element, 'default', 'collab');

const doiAndNotes = (element: Element) =>
	apply(childrenNamed(element, 'pub-id').filter(isDoi)) +
	select(element, 'default', 'note', 'comment');

const citationId = (element: Element) => {
	if (element.attributes.id) {
		return idItem(element.attributes.id);
	}
	if (element.parent?.attributes.id) {
		return idItem(element.parent.attributes.id);
	}
	const labelText = childrenNamed(element.parent, 'label')
		.flatMap((label) => label.children)
		.find((node) => node.kind === 'text');
	return idItem(textOf(labelText));
};

const ARTICLE = ['journal', 'article', 'article-journal', 'article-magazine', 'article-newspaper'];
const BOOK = [
	'book',
	'bill',
	'graphic',
	'legal_case',
	'legislation',
	'motion_picture',
	'report',
	'song',
];

const bookFields = (element: Element) =>
	select(element, 'default', 'year') +
	select(element, 'default', 'volume') +
	select(element, 'default', 'series') +
	select(element, 'default', 'edition') +
	select(element, 'default', 'month') +
	select(element, 'default', 'isbn') +
	select(element, 'default', 'publisher-name') +
	select(element, 'default', 'address');

const citation: Rule = (element) => {
	const type = element.attributes['publication-type'];
	const id = citationId(element);
	if (ARTICLE.includes(type)) {
		return (
			`@article{${id}` +
			select(element, 'default', 'article-title') +
			contributors(element) +
			select(element, 'default', 'year') +
			select(element, 'default', 'abstract') +
			select(element, 'default', 'volume') +
			select(element, 'default', 'issue') +
			select(element, 'default', 'number') +
			select(element, 'default', 'month') +
			select(element, 'default', 'source', 'journal') +
			select(element, 'default', 'fpage') +
			doiAndNotes(element) +
			'}'
		);
	}
	if (BOOK.includes(type) || type === 'conference') {
		return (
			`@${type === 'conference' ? 'conference' : 'book'}{${id}` +
			select(element, 'book', 'source', 'title') +
			contributors(element) +
			bookFields(element) +
			select(element, 'default', 'organization') +
			doiAndNotes(element) +
			'}'
		);
	}
	if (type === 'book-chapter' || type === 'inbook') {
		return (
			`@inbook{${id}` +
			select(element, 'inbook', 'source', 'booktitle') +
			select(element, 'inbook', 'chapter-title', 'title') +
			select(element, 'default', 'chapter') +
			contributors(element) +
			bookFields(element) +
			select(element, 'default', 'fpage') +
			doiAndNotes(element) +
			'}'
		);
	}
	if (type === 'thesis' || type === 'phdthesis') {
		return (
			`@phdthesis{${id}` +
			select(element, 'book', 'source', 'title') +
			contributors(element) +
			select(element, 'default', 'year') +
			select(element, 'default', 'month') +
			select(element, 'default', 'isbn') +
			select(element, 'default', 'school') +
			select(element, 'default', 'publisher-name') +
			select(element, 'default', 'address') +
			select(element, 'default', 'fpage') +
			doiAndNotes(element) +
			'}'
		);
	}
	return (
		`@misc{${id}` +
		contributors(element) +
		select(element, 'default', 'year') +
		select(element, 'default', 'number') +
		select(element, 'default', 'month') +
		select(element, 'default', 'ext-link') +
		select(element, 'book', 'source', 'title') +
		doiAndNotes(element) +
		'}'
	);
};

const field =
	(key: string): Rule =>
	(element) =>
		item(key, textOf(element));

const ownName: Rule = (element) => item(element.name, textOf(element));

const person: Rule = (element, position, last) =>
	textOf(childrenNamed(element, 'surname')[0]) +
	select(element, 'name', 'suffix') +
	select(element, 'name', 'given-names') +
	(position === last ? '' : ' and ');

const RULES: Record<Mode, (element: Element) => Rule | undefined> = {
	default: (element) => {
		if (isDoi(element)) {
			return (doi) =>
				item('url', `https://doi.org/${textOf(doi)}`) + item('doi', textOf(doi));
		}
		if (isPersonGroup(element)) {
			return (group) =>
				item(
					group.attributes['person-group-type'],
					select(group, 'default', 'name') + select(group, 'default', 'string-name'),
				);
		}
		switch (element.name) {
			case 'mixed-citation':
			case 'element-citation':
				return citation;
			case 'fpage':
				return (fpage) =>
					item(
						'pages',
						`${textOf(fpage)}-${textOf(childrenNamed(fpage.parent, 'lpage')[0])}`,
					);
			case 'publisher-name':
				return field('publisher');
			case 'article-title':
				return field('title');
			case 'source':
			case 'journal':
				return field('journal');
			case 'note':
			case 'comment':
				return field('note');
			case 'ext-link':
				return field('url');
			case 'collab':
				return (collab) => item('author', `{${textOf(collab)}}`);
			case 'name':
			case 'string-name':
				return person;
			case 'pub-date':
				return (date) => select(date, 'default', 'year') + select(date, 'default', 'month');
			case 'month':
				return (month) =>
					item('month', substring(MONTHS, toNumber(month.attributes.number) * 3, 3));
			case 'issn':
				return (issn) => (textOf(issn) === '0000-0000' ? '' : item('issn', textOf(issn)));
			case 'series':
			case 'address':
			case 'school':
			case 'organization':
			case 'isbn':
			case 'year':
			case 'volume':
			case 'number':
			case 'issue':
			case 'edition':
			case 'chapter':
				return ownName;
			default:
				return undefined;
		}
	},
	book: (element) => (['source', 'title'].includes(element.name) ? field('title') : undefined),
	inbook: (element) => {
		if (['source', 'booktitle'].includes(element.name)) {
			return field('booktitle');
		}
		return ['chapter-title', 'title'].includes(element.name) ? field('title') : undefined;
	},
	name: (element) =>
		['given-names', 'suffix'].includes(element.name)
			? (part) => `, ${textOf(part)}`
			: undefined,
	markup: () => undefined,
};

/** Each node through the rule for it; an element with no rule passes its children through, and text passes as it is. */
function apply(nodes: Node[], mode: Mode = 'default'): string {
	return nodes
		.map((node, index) => {
			if (node.kind === 'silent') {
				return '';
			}
			if (node.kind === 'text') {
				return node.value;
			}
			const rule = RULES[mode](node);
			return rule ? rule(node, index + 1, nodes.length) : apply(node.children, mode);
		})
		.join('');
}

/** BibTeX for every `article/back/ref-list/ref` of a JATS file. */
export const jatsToBibtex = (file: Buffer): string => {
	const document = parse(decode(file));
	const refs = childrenNamed(document, 'article')
		.flatMap((article) => childrenNamed(article, 'back'))
		.flatMap((back) => childrenNamed(back, 'ref-list'))
		.flatMap((list) => childrenNamed(list, 'ref'));
	return apply(refs);
};
