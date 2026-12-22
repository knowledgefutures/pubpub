/** Parses HTML into an element whose images and scripts are never loaded. */
export const parseInertHtml = (html: string): HTMLElement => {
	const container = document.implementation.createHTMLDocument('').createElement('div');
	container.innerHTML = html;
	return container;
};
