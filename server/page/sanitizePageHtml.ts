import type { LayoutBlock } from 'utils/layout';

import { sanitizePageHtml } from 'utils/pageHtml';

/** Sanitizes the HTML of any html blocks in a page or collection layout. */
export const sanitizeLayoutBlocks = <T extends LayoutBlock>(blocks: T[]): T[] =>
	blocks.map((block) => {
		if (block.type !== 'html' || !block.content?.html) {
			return block;
		}
		return {
			...block,
			content: { ...block.content, html: sanitizePageHtml(block.content.html) },
		};
	});
