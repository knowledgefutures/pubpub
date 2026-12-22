import type { DocJson } from 'types';

import React from 'react';

import ReactDOMServer from 'react-dom/server';

import { editorSchema, renderStatic } from 'client/components/Editor';
import { BadRequestError } from 'server/utils/errors';

const maxDocLength = 500_000;
const maxDocDepth = 100;

const isWithinDepth = (node: any, depth = maxDocDepth): boolean =>
	depth > 0 &&
	(!Array.isArray(node?.content) ||
		node.content.every((child: any) => isWithinDepth(child, depth - 1)));

/** Throws when a document has content that the editor can't show. */
export const assertDocRenders = (doc: DocJson | null | undefined) => {
	if (!doc || Object.keys(doc).length === 0) {
		return;
	}
	if (!isWithinDepth(doc) || JSON.stringify(doc).length > maxDocLength) {
		throw new BadRequestError(new Error('Content is too long'));
	}
	try {
		const elements = renderStatic({ schema: editorSchema, doc, noteManager: undefined });
		ReactDOMServer.renderToStaticMarkup(React.createElement('div', null, ...elements));
	} catch {
		throw new BadRequestError(new Error('Invalid content'));
	}
};
