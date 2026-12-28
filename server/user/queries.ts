import type { CreationAttributes } from 'sequelize';

import { User } from 'server/models';
import { isStaffVisitBy, isTokenRequestBy, requestAllowsStaffRights } from 'server/requestLimits';
import { expect } from 'utils/assert';
import { normalizeOrcid } from 'utils/orcid';
import { slugifyString } from 'utils/strings';

type InputValues = CreationAttributes<User> & {
	subscribed?: boolean;
	password: string;
};

export const getSuggestedEditsUserInfo = async (suggestionUserId: string) => {
	const user = expect(await User.findOne({ where: { id: suggestionUserId } }));
	const { fullName, initials, avatar } = user;
	return { fullName, initials, avatar };
};

export const updateUser = (
	inputValues: InputValues & { userId: string },
	updatePermissions,
	req,
) => {
	// Filter to only allow certain fields to be updated
	const filteredValues: Record<string, any> = {};
	Object.keys(inputValues).forEach((key) => {
		if (updatePermissions.includes(key)) {
			filteredValues[key] = inputValues[key];
		}
	});
	if (filteredValues.slug) {
		filteredValues.slug = slugifyString(filteredValues.slug);
	}
	if (filteredValues.firstName) {
		filteredValues.firstName = filteredValues.firstName.trim();
	}
	if (filteredValues.lastName) {
		filteredValues.lastName = filteredValues.lastName.trim();
	}

	if (filteredValues.firstName && filteredValues.lastName) {
		filteredValues.fullName = `${filteredValues.firstName} ${filteredValues.lastName}`;
		filteredValues.initials = `${filteredValues.firstName[0]}${filteredValues.lastName[0]}`;
	}

	if (filteredValues.orcid) {
		const normalized = normalizeOrcid(filteredValues.orcid as string);

		if (!normalized) {
			throw new Error('Invalid ORCID');
		}

		filteredValues.orcid = normalized;
	}

	// A bit of extra paranoia
	delete filteredValues.isSuperAdmin;

	return User.update(filteredValues, {
		where: { id: inputValues.userId },
		individualHooks: true,
	}).then(() => filteredValues);
};

type MaybeUserId = undefined | null | string;

/** Whether this account is a superadmin's, whoever is asking. Not a permission check. */
export const isSuperAdminAccount = async ({ userId }: { userId: MaybeUserId }) => {
	if (!userId) {
		return false;
	}
	const user = expect(await User.findOne({ where: { id: userId } }));
	return user.isSuperAdmin;
};

/** Whether the acting user can do staff things here. */
export const canActAsSuperAdmin = async ({ userId }: { userId: MaybeUserId }) => {
	if (!userId || isTokenRequestBy(userId) || !requestAllowsStaffRights()) {
		return false;
	}
	return isSuperAdminAccount({ userId });
};

/** Whether the acting user can do staff things in this community, which includes a staff visit. */
export const canActAsSuperAdminInCommunity = async ({
	userId,
	communityId,
}: {
	userId: MaybeUserId;
	communityId: string;
}) => {
	if (userId && isStaffVisitBy(userId, communityId)) {
		return true;
	}
	return canActAsSuperAdmin({ userId });
};
