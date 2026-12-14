import { communityUrl } from 'utils/canonicalUrls';
import { findCommunityByHostname } from 'utils/ensureUserIsCommunityAdmin';
import { isDuqDuq } from 'utils/environment';

/** Host for links in emails: the matching community's own host from the DB, else the main site. */
export const getEmailHost = async (hostname: string) => {
	const community = await findCommunityByHostname(hostname);
	if (community) {
		return new URL(communityUrl(community)).host;
	}
	return isDuqDuq() ? 'www.duqduq.org' : 'www.pubpub.org';
};
