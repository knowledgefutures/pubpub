import { AsyncLocalStorage } from 'async_hooks';

import { isUserBannedInCommunity } from 'server/communityBan/queries';
import { ForbiddenError } from 'server/utils/errors';

type RequestLimits = {
	/** Set while the request is signed in with an API token. */
	token?: { userId: string; communityId: string };
	/** Set while the request is signed in with a session on a community's host. */
	communitySession?: { userId: string; getCommunityId: () => Promise<string | null> };
	/** Set while the request may change data. */
	mutatingUserId?: string;
	/** Set while the request is on a host where superadmins are ordinary users. */
	hasNoStaffRights?: boolean;
	/** Set while a superadmin visits this community. */
	staffVisit?: { userId: string; communityId: string };
};

const requestLimitsStorage = new AsyncLocalStorage<RequestLimits>();

export const runWithRequestLimits = (limits: RequestLimits, fn: () => void) =>
	requestLimitsStorage.run({ ...requestLimitsStorage.getStore(), ...limits }, fn);

export const getRequestToken = () => requestLimitsStorage.getStore()?.token;

/** Whether the request is signed in as this user with an API token. */
export const isTokenRequestBy = (userId: string) => getRequestToken()?.userId === userId;

const getCommunitySession = (userId: string | null | undefined) => {
	const session = requestLimitsStorage.getStore()?.communitySession;
	return session && session.userId === userId ? session : undefined;
};

/** Whether this user's session in the request works for one community only. */
export const isCommunitySessionBy = (userId: string | null | undefined) =>
	!!getCommunitySession(userId);

/** The one community this user's session works for, or undefined if it works for all of them. */
export const getSessionCommunityId = async (
	userId: string | null | undefined,
): Promise<string | null | undefined> => getCommunitySession(userId)?.getCommunityId();

/** False if the request is this user's, on the host of another community. */
export const canSessionUseCommunity = async (
	userId: string | null | undefined,
	communityId: string,
) => {
	const sessionCommunityId = await getSessionCommunityId(userId);
	return sessionCommunityId === undefined || sessionCommunityId === communityId;
};

/** The user, or null where their session doesn't count: they see that community as a visitor. */
export const getViewerInCommunity = async (
	userId: string | null | undefined,
	communityId: string,
) => ((await canSessionUseCommunity(userId, communityId)) ? userId : null);

/** Whether superadmins can use their rights in this request. Always true outside a request. */
export const requestAllowsStaffRights = () => !requestLimitsStorage.getStore()?.hasNoStaffRights;

/** Whether the request is part of this user's staff visit to this community. */
export const isStaffVisitBy = (userId: string, communityId: string) => {
	const visit = requestLimitsStorage.getStore()?.staffVisit;
	return visit?.userId === userId && visit.communityId === communityId;
};

/** Throws if the request's user may not act on this community, whatever their role in it. */
export const assertRequestCanUseCommunity = async (
	userId: string | null | undefined,
	communityId: string,
) => {
	const { token, mutatingUserId } = requestLimitsStorage.getStore() ?? {};
	if (!userId) {
		return;
	}
	if (token?.userId === userId && token.communityId !== communityId) {
		throw new ForbiddenError(new Error('Token is not for this community'));
	}
	if (!(await canSessionUseCommunity(userId, communityId))) {
		throw new ForbiddenError(new Error('Session is not for this community'));
	}
	if (mutatingUserId === userId && (await isUserBannedInCommunity(userId, communityId))) {
		throw new ForbiddenError(new Error('User is banned from this community'));
	}
};
