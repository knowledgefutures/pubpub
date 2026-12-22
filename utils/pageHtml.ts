import sanitizeHtml from 'sanitize-html';

import { normalizeResizeUrlsInHtml } from './images';

// Inside an <svg>, browsers read the content of <style> as markup
const escapeTagsInCss = (css: string) => css.replace(/<(?=[a-z/!?])/gi, '\\3c ');

export const sanitizePageHtml = (html: string) => {
	const sanitized = sanitizeHtml(html, {
		allowedTags: [
			'h1',
			'h2',
			'h3',
			'h4',
			'h5',
			'h6',
			'blockquote',
			'p',
			'a',
			'ul',
			'ol',
			'nl',
			'li',
			'b',
			'i',
			'strong',
			'em',
			'strike',
			'code',
			'hr',
			'br',
			'div',
			'table',
			'thead',
			'caption',
			'tbody',
			'tr',
			'th',
			'td',
			'pre',
			'img',
			'video',
			'iframe',
			'style',
			'svg',
			'path',
			'span',
		],
		allowVulnerableTags: true, // Required for <style>
		allowedAttributes: {
			'*': [
				'class',
				'id',
				'style',
				'src',
				'width',
				'height',
				'preload',
				'controls',
				'allowfullscreen',
				'frameborder',
				'viewBox',
				'd',
				'fill-rule',
				'role',
			],
			a: ['href', 'target', 'rel'],
			img: ['alt'],
		},
		allowedSchemes: ['http', 'https', 'mailto', 'tel'],
		parseStyleAttributes: false,
		transformTags: {
			a: (tagName, attribs) => {
				const needsRel = attribs.target && attribs.target === '_blank';
				const newAttribs = { ...attribs };
				if (needsRel) {
					newAttribs.rel = 'noopener noreferrer';
				}
				return {
					tagName: 'a',
					attribs: newAttribs,
				};
			},
		},
	});
	return sanitized.replace(
		/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
		(_, open, css, close) => open + escapeTagsInCss(css) + close,
	);
};

/** The HTML of a layout block, ready to show. */
export const renderPageHtml = (html: string) => sanitizePageHtml(normalizeResizeUrlsInHtml(html));
