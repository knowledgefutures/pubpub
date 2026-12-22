/** A superadmin's time-limited rights in one community. */
export type StaffVisit = {
	communityId: string;
	/** The host the visit is on */
	host: string;
	/** When it ends, in milliseconds since the epoch */
	until: number;
};
