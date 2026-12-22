/** Staff visits: a superadmin's rights in one community, on its own host, for an hour. */

import type { Request } from 'express';

import type { StaffVisit } from 'types';

import { setSubdomain } from 'server/dev/api';
import { findCommunityByHostname } from 'utils/ensureUserIsCommunityAdmin';
import { canSelectCommunityForDevelopment, isDevelopment } from 'utils/environment';

import { getPlatformHost, hasCommunityHosts } from './sessionTransfer';

const VISIT_MS = 60 * 60 * 1000;
const REQUEST_TTL_MS = 60 * 1000;

/** Finds a community by its subdomain, host, or URL. */
export const findCommunityToVisit = (input: string) => {
	const [host] = input
		.trim()
		.toLowerCase()
		.replace(/^https?:\/\//, '')
		.split(/[/:?#]/);
	return host ? findCommunityByHostname(host) : null;
};

/** Prepares a visit, and returns the URL that starts it. */
export const requestStaffVisit = async (
	req: Request,
	community: { id: string; subdomain: string },
): Promise<string> => {
	const host = getPlatformHost(community.subdomain);
	const createVisit = (ms: number): StaffVisit => ({
		communityId: community.id,
		host,
		until: Date.now() + ms,
	});
	if (canSelectCommunityForDevelopment() && !hasCommunityHosts()) {
		await setSubdomain(community.subdomain);
		req.session.staffVisit = createVisit(VISIT_MS);
		return '/';
	}
	req.session.requestedStaffVisit = createVisit(REQUEST_TTL_MS);
	return `${isDevelopment() ? 'http' : 'https'}://${host}/auth/login`;
};

/** The visit this browser just asked for on `host`, once. */
export const takeRequestedStaffVisit = (
	req: Request,
	host: string | undefined,
): StaffVisit | undefined => {
	const requested = req.session.requestedStaffVisit;
	if (!requested || requested.host !== host) return undefined;
	delete req.session.requestedStaffVisit;
	if (!req.user?.isSuperAdmin || !(Date.now() < requested.until)) return undefined;
	return { ...requested, until: Date.now() + VISIT_MS };
};
