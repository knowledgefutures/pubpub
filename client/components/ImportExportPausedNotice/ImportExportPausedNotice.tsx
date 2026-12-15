import React from 'react';

import { Callout } from '@blueprintjs/core';

import { importExportPausedMessage } from 'client/utils/importExportPause';
import { usePageContext } from 'utils/hooks';

/** True while IMPORT_EXPORT_PAUSED is set on the server. */
export const useIsImportExportPaused = () => {
	const { locationData } = usePageContext();
	return !!locationData?.isImportExportPaused;
};

type Props = {
	className?: string;
};

const ImportExportPausedNotice = ({ className }: Props) => (
	<Callout className={className} intent="primary" icon="time" role="status">
		{importExportPausedMessage}
	</Callout>
);

export default ImportExportPausedNotice;
