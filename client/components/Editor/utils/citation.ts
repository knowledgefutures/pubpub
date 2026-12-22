export const getCitationInlineLabel = (citationNode) => {
	const { count, citation, customLabel } = citationNode.attrs;
	if (customLabel) {
		return String(customLabel);
	}
	if (citation && citation.inline) {
		return String(citation.inline);
	}
	return `[${count}]`;
};
