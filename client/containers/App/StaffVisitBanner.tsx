import React, { useCallback, useState } from 'react';

import { Button } from '@blueprintjs/core';

import { apiFetch } from 'client/utils/apiFetch';
import { Icon } from 'components';
import { mainSiteUrl } from 'utils/canonicalUrls';

import './staffVisitBanner.scss';

type Props = {
	communityTitle: string;
};

const StaffVisitBanner = (props: Props) => {
	const { communityTitle } = props;
	const [isLoading, setIsLoading] = useState(false);
	const [hasError, setHasError] = useState(false);

	const handleEndVisit = useCallback(async () => {
		setIsLoading(true);
		setHasError(false);
		try {
			await apiFetch.post('/auth/staff-visit/end');
			window.location.assign(mainSiteUrl('/superadmin'));
		} catch {
			setHasError(true);
			setIsLoading(false);
		}
	}, []);

	return (
		<div className="staff-visit-banner-component">
			<Icon icon="crown" iconSize={16} />
			<div className="text">
				Staff visit: you have superadmin rights in <b>{communityTitle}</b> for up to an
				hour.
				{hasError && ' The visit could not be ended. Please try again.'}
			</div>
			<Button className="end-button" small loading={isLoading} onClick={handleEndVisit}>
				End visit
			</Button>
		</div>
	);
};

export default StaffVisitBanner;
