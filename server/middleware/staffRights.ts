import type { Request, RequestHandler } from 'express';

import type { StaffVisit, UserWithPrivateFields } from 'types';

import { isAppHost } from 'server/kf/sessionTransfer';
import { runWithRequestLimits } from 'server/requestLimits';
import { getPublicHost } from 'server/utils/publicHost';

/** Makes a superadmin an ordinary user for this request, without marking the row as changed. */
export const dropStaffRights = (user: UserWithPrivateFields) => {
	const { dataValues } = user as unknown as { dataValues: { isSuperAdmin: boolean } };
	dataValues.isSuperAdmin = false;
};

const getStaffVisit = (req: Request): StaffVisit | undefined => {
	const visit = req.session.staffVisit;
	if (!visit || visit.host !== getPublicHost(req)) {
		return undefined;
	}
	if (!req.user?.isSuperAdmin || !(Date.now() < visit.until)) {
		delete req.session.staffVisit;
		return undefined;
	}
	return visit;
};

/** Superadmins have their rights on the app's own host only, and in a community during a staff visit. */
export const staffRightsMiddleware = (): RequestHandler => {
	return (req, _res, next) => {
		const { user } = req;
		req.isStaff = !!user?.isSuperAdmin;
		req.staffVisit = getStaffVisit(req);
		if (isAppHost(req)) {
			return next();
		}
		if (user) {
			dropStaffRights(user);
		}
		const staffVisit =
			user && req.staffVisit
				? { userId: user.id, communityId: req.staffVisit.communityId }
				: undefined;
		return runWithRequestLimits({ hasNoStaffRights: true, staffVisit }, next);
	};
};
