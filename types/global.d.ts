import type { StaffVisit } from './staffVisit';
import type { UserWithPrivateFields } from './user';

export {};

declare global {
	namespace Express {
		export interface Request {
			user?: UserWithPrivateFields;
			authTokenCommunityId?: string;
			/** The signed-in account is a superadmin's. For display only. */
			isStaff?: boolean;
			/** The staff visit this request is part of */
			staffVisit?: StaffVisit;
		}
	}
}

declare module 'express-session' {
	interface SessionData {
		kfSessionId?: string;
		kfRefreshToken?: string;
		kfNextCheck?: number;
		/** The host this session was made on, and the only one it counts on */
		host?: string;
		/** A visit that starts once this browser signs in on the community's host */
		requestedStaffVisit?: StaffVisit;
		staffVisit?: StaffVisit;
		passport?: { user?: string };
	}
}
