import React from 'react';

import { sanitizeRichHtml } from 'utils/sanitizeHtml';

export const renderHtmlChildren = (isStaticallyRendered, html, wrapperElement = 'span') => {
	const sanitizedHtml = sanitizeRichHtml(html);
	if (isStaticallyRendered) {
		return React.createElement(wrapperElement, {
			dangerouslySetInnerHTML: { __html: sanitizedHtml },
		});
	}
	const outputElem = document.createElement(wrapperElement);
	outputElem.innerHTML = sanitizedHtml;
	return outputElem;
};
