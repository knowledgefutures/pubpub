import React, { useState } from 'react';

import { Button, FormGroup, InputGroup } from '@blueprintjs/core';

import { useStaffVisit } from './useStaffVisit';

import './staffVisitForm.scss';

const StaffVisitForm = () => {
	const [community, setCommunity] = useState('');
	const { startVisit, isLoading, error } = useStaffVisit();

	const handleSubmit = (evt: React.FormEvent) => {
		evt.preventDefault();
		startVisit(community);
	};

	return (
		<form className="staff-visit-form-component" onSubmit={handleSubmit}>
			<FormGroup
				label="Visit a community as staff"
				labelFor="staff-visit-community"
				intent={error ? 'danger' : 'none'}
				helperText={
					error ??
					'You have superadmin rights in that community for one hour. Elsewhere, they only work on this site.'
				}
			>
				<InputGroup
					id="staff-visit-community"
					placeholder="Subdomain or host"
					value={community}
					onChange={(evt) => setCommunity(evt.target.value)}
					rightElement={
						<Button
							minimal
							type="submit"
							icon="log-in"
							loading={isLoading}
							disabled={!community.trim()}
						>
							Visit
						</Button>
					}
				/>
			</FormGroup>
		</form>
	);
};

export default StaffVisitForm;
