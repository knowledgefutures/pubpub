import type { Pub } from 'types';

import React from 'react';

import { usePageContext } from 'utils/hooks';
import { sanitizeTitleHtml } from 'utils/sanitizeHtml';

type Props = {
	pubData: Pub;
	shouldUseHtmlTitle?: boolean;
};

const PubTitle = (props: Props) => {
	const {
		shouldUseHtmlTitle: providedShouldUseHtmlTitle,
		pubData: { title, htmlTitle },
	} = props;
	const { featureFlags } = usePageContext();
	const shouldUseHtmlTitle = providedShouldUseHtmlTitle || featureFlags.htmlPubHeaderValues;

	if (shouldUseHtmlTitle && htmlTitle) {
		return <span dangerouslySetInnerHTML={{ __html: sanitizeTitleHtml(htmlTitle) }} />;
	}

	return <>{title}</>;
};

export default PubTitle;
