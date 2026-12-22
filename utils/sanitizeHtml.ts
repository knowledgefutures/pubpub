import sanitize, { type IOptions } from 'sanitize-html';

// Everything KaTeX produces
const mathTags = [
	'math',
	'semantics',
	'annotation',
	'mrow',
	'mi',
	'mo',
	'mn',
	'ms',
	'mtext',
	'mspace',
	'msup',
	'msub',
	'msubsup',
	'mfrac',
	'msqrt',
	'mroot',
	'mover',
	'munder',
	'munderover',
	'mtable',
	'mtr',
	'mtd',
	'mlabeledtr',
	'mstyle',
	'mpadded',
	'mphantom',
	'menclose',
	'merror',
	'svg',
	'path',
	'line',
	'math-inline',
	'math-display',
];

const mathAttributes = [
	'accent',
	'accentunder',
	'columnalign',
	'columnlines',
	'columnspacing',
	'depth',
	'display',
	'displaystyle',
	'encoding',
	'fence',
	'linethickness',
	'lspace',
	'mathbackground',
	'mathcolor',
	'mathsize',
	'mathvariant',
	'maxsize',
	'minsize',
	'movablelimits',
	'notation',
	'rowlines',
	'rowspacing',
	'rspace',
	'scriptlevel',
	'separator',
	'side',
	'stretchy',
	'symmetric',
	'voffset',
	'xmlns',
	'viewbox',
	'preserveaspectratio',
	'd',
	'x1',
	'x2',
	'y1',
	'y2',
	'stroke-width',
];

const richOptions: IOptions = {
	allowedTags: [
		...sanitize.defaults.allowedTags,
		...mathTags,
		'audio',
		'del',
		'img',
		'ins',
		'strike',
		'video',
	],
	allowedAttributes: {
		'*': [
			'class',
			'style',
			'title',
			'dir',
			'lang',
			'width',
			'height',
			'colspan',
			'rowspan',
			'spellcheck',
			'aria-*',
			'data-*',
			...mathAttributes,
		],
		a: ['href', 'target', 'rel'],
		audio: ['src', 'controls', 'preload'],
		img: ['src', 'srcset', 'alt'],
		ol: ['start'],
		video: ['src', 'controls', 'loop', 'poster', 'preload'],
	},
	allowedSchemes: ['http', 'https', 'mailto', 'tel', 'ftp'],
	allowedSchemesByTag: { img: ['http', 'https', 'data'] },
	parseStyleAttributes: false,
};

const titleOptions: IOptions = {
	allowedTags: ['i', 'em', 'b', 'strong', 'u', 's', 'sub', 'sup', 'br'],
	allowedAttributes: {},
};

const sanitizeWith = (html: unknown, options: IOptions): string => {
	if (typeof html !== 'string') {
		return '';
	}
	return html.includes('<') ? sanitize(html, options) : html;
};

/** For captions, notes, citations, and equations. */
export const sanitizeRichHtml = (html: unknown) => sanitizeWith(html, richOptions);

/** For the HTML version of a Pub's title or description. */
export const sanitizeTitleHtml = (html: unknown) => sanitizeWith(html, titleOptions);

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escapes text for use in HTML or XML. */
export const escapeHtml = (text: unknown) =>
	String(text ?? '').replace(/[&<>"']/g, (char) => entities[char]);
