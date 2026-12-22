import React from 'react';

import { Button } from '@blueprintjs/core';

import { useStaffVisit } from './useStaffVisit';

type Props = {
	subdomain: string;
};

const StaffVisitButton = (props: Props) => {
	const { subdomain } = props;
	const { startVisit, isLoading, error } = useStaffVisit();

	return (
		<Button
			minimal
			icon="log-in"
			intent={error ? 'danger' : 'none'}
			title={error ?? 'Open this community with superadmin rights for one hour'}
			loading={isLoading}
			onClick={() => startVisit(subdomain)}
		>
			Visit as staff
		</Button>
	);
};

export default StaffVisitButton;
