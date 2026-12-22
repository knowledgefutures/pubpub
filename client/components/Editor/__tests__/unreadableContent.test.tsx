import React from 'react';

import ReactDOMServer from 'react-dom/server';
import { vi } from 'vitest';

import Editor, { getEmptyDoc } from 'client/components/Editor';

const render = (initialContent: any, isReadOnly = true) =>
	ReactDOMServer.renderToString(
		<Editor initialContent={initialContent} isReadOnly={isReadOnly} />,
	);

describe('Editor', () => {
	beforeEach(() => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	it.each([
		[{}],
		[{ type: 'nope' }],
		[{ type: 'doc' }],
		['text'],
	])('shows an empty document when it cannot read %j', (content) => {
		expect(render(content)).toContain('class="editor');
	});

	it('shows a readable document', () => {
		const text = { type: 'text', text: 'Hello' };
		expect(
			render({ type: 'doc', content: [{ type: 'paragraph', content: [text] }] }),
		).toContain('Hello');
		expect(render(getEmptyDoc())).toContain('class="editor');
	});

	it('does not open an unreadable document for editing', () => {
		expect(() => render({ type: 'nope' }, false)).toThrow();
	});
});
