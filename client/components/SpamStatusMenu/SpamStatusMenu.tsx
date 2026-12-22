import type { SpamAction } from 'client/containers/SuperAdminDashboard/UserSpam/MarkSpamStatusButton';
import type { SpamStatus } from 'types';

import React, { useCallback, useState } from 'react';

import { AnchorButton } from '@blueprintjs/core';

import UserSpamActions from 'client/containers/SuperAdminDashboard/UserSpam/UserSpamActions';
import { apiFetch } from 'client/utils/apiFetch';
import { Icon } from 'components';
import { MenuButton } from 'components/Menu';
import { accountPageUrl } from 'utils/canonicalUrls';
import { usePageContext } from 'utils/hooks';
import { getSuperAdminTabUrl } from 'utils/superAdmin';

import './SpamStatusMenu.scss';

type Props = {
	userId: string;
	userSlug: string;
	currentStatus?: SpamStatus | null;
	onStatusChanged?: (status: SpamStatus | null) => void;
	small?: boolean;
};

/** Sets a user's spam status on the main site; elsewhere, links staff to where they can. */
const SpamStatusMenu = (props: Props) => {
	const { userId, userSlug, currentStatus = null, onStatusChanged, small = true } = props;
	const { loginData } = usePageContext();
	const [isLoading, setIsLoading] = useState(false);

	const handleAction = useCallback(
		async (action: SpamAction) => {
			setIsLoading(true);

			try {
				if (action === 'remove') {
					await apiFetch.delete('/api/spamTags/user', { userId });
				} else {
					await apiFetch.put('/api/spamTags/user', { status: action, userId });
				}
				onStatusChanged?.(action === 'remove' ? null : action);
			} finally {
				setIsLoading(false);
			}
		},
		[userId, onStatusChanged],
	);

	if (!loginData.isSuperAdmin) {
		return (
			<AnchorButton
				icon={<Icon icon="shield" iconSize={small ? 12 : 14} />}
				minimal
				small={small}
				className="spam-button"
				href={accountPageUrl(
					`${getSuperAdminTabUrl('spamUsers')}?q=${encodeURIComponent(userSlug)}`,
				)}
				target="_blank"
				title="Review this user in the superadmin dashboard"
			>
				Spam
			</AnchorButton>
		);
	}

	return (
		<MenuButton
			aria-label="Spam actions"
			buttonContent="Spam"
			className="spam-menu"
			buttonProps={{
				icon: <Icon icon="shield" iconSize={small ? 12 : 14} />,
				minimal: true,
				small,
				loading: isLoading,
				className: 'spam-button',
			}}
		>
			<UserSpamActions userId={userId} status={currentStatus} handleAction={handleAction} />
		</MenuButton>
	);
};

export default SpamStatusMenu;
