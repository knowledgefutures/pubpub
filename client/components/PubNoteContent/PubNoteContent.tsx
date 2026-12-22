import React, { useMemo } from 'react';

import { renderNoteHtml } from 'utils/noteHtml';

import './pubNoteContent.scss';

type Props = {
	structured?: string;
	unstructured?: string;
};

const PubNoteContent = React.forwardRef((props: Props, ref: React.Ref<any>) => {
	const { structured = '', unstructured = '' } = props;
	const linkedStructured = useMemo(() => renderNoteHtml(structured), [structured]);
	const linkedUnstructured = useMemo(() => renderNoteHtml(unstructured), [unstructured]);
	return (
		<span ref={ref} className="pub-note-content-component">
			<span dangerouslySetInnerHTML={{ __html: linkedStructured }} />
			<span dangerouslySetInnerHTML={{ __html: linkedUnstructured }} />
		</span>
	);
});

export default PubNoteContent;
