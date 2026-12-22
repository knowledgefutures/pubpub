import type { FilterTerm, NotificationsState } from './types';

import React, { useState } from 'react';

import { AnchorButton, Classes, InputGroup } from '@blueprintjs/core';
import classNames from 'classnames';

import { accountPageUrl } from 'utils/canonicalUrls';

import PubNotifications from './PubNotifications';

type Props = {
	state: NotificationsState;
};

const UserNotifications = (props: Props) => {
	const { state } = props;
	const { pubStates } = state;
	const [filterTerm, setFilterTerm] = useState<FilterTerm>(null);
	const [container, setContainer] = useState<null | HTMLDivElement>(null);

	return (
		<div
			ref={setContainer}
			className={classNames(
				'user-notifications-component',
				Classes.CARD,
				Classes.ELEVATION_2,
			)}
		>
			<div className="top-controls-bar">
				<InputGroup
					fill
					leftIcon="search"
					value={filterTerm || ''}
					placeholder="Filter notifications"
					onChange={(evt: any) => setFilterTerm(evt.target.value)}
				/>
				<AnchorButton
					minimal
					className="preferences-button"
					icon="cog"
					aria-label="Notification preferences"
					href={accountPageUrl('/legal/settings#notification-preferences')}
				/>
			</div>
			<div className="pubs">
				{pubStates.map((pubState) => (
					<PubNotifications
						state={pubState}
						key={pubState.pub.id}
						filterTerm={filterTerm}
						container={container}
					/>
				))}
			</div>
		</div>
	);
};

export default UserNotifications;
