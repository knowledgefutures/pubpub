import type { Request, Response } from 'express';

import { setCacheCookie } from 'utils/caching/cacheCookie';
import { getPPLic } from 'utils/caching/getHashedUserId';
import { schedulePurge } from 'utils/caching/schedulePurgeWithSentry';

import { defer } from './deferred';
import { deleteSessionsByKfSessionId } from './session';

/** Signs out on this host, and ends the sessions of the same KF login on other hosts. */
export const logout = async (req: Request, res: Response) => {
	const { user, session } = req;
	const { kfSessionId } = session;
	res.cookie('gdpr-consent-survives-login', 'no');
	setCacheCookie(req, res, null);
	req.logout();
	delete session.kfSessionId;
	delete session.kfRefreshToken;
	delete session.kfNextCheck;
	delete session.requestedStaffVisit;
	delete session.staffVisit;
	if (kfSessionId) {
		await deleteSessionsByKfSessionId(kfSessionId);
	}
	if (user) {
		defer(() => schedulePurge(getPPLic(user)));
	}
};
