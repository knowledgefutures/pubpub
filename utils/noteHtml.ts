import linkifyHtml from 'linkify-html';

import { sanitizeRichHtml } from './sanitizeHtml';

/** Links the URLs in a note's HTML and sanitizes the result. */
export const renderNoteHtml = (html: unknown) =>
	sanitizeRichHtml(linkifyHtml(sanitizeRichHtml(html)))
		.split('\n')
		.join('');
