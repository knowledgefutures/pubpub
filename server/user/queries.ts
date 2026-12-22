import { type CreationAttributes, Op } from 'sequelize';
import { promisify } from 'util';

import { Signup, User } from 'server/models';
import { isStaffVisitBy, isTokenRequestBy, requestAllowsStaffRights } from 'server/requestLimits';
import { subscribeUser } from 'server/utils/mailchimp';
import { expect } from 'utils/assert';
import { normalizeOrcid } from 'utils/orcid';
import { slugifyString } from 'utils/strings';

type InputValues = CreationAttributes<User> & {
	subscribed?: boolean;
	password: string;
};
export const createUser = async (inputValues: InputValues) => {
	const email = inputValues.email.toLowerCase().trim();
	const firstName = inputValues.firstName.trim();
	const lastName = inputValues.lastName.trim();
	const fullName = `${firstName} ${lastName}`;
	const initials = `${firstName[0]}${lastName[0]}`;
	const newSlug = slugifyString(fullName);
	const existingSlugCount = await User.count({
		where: {
			slug: { [Op.like]: `${newSlug}%` },
		},
	});
	const newUser = {
		slug: `${newSlug}${existingSlugCount ? `-${existingSlugCount + 1}` : ''}`,
		firstName,
		lastName,
		fullName,
		initials,
		email,
		avatar: inputValues.avatar,
		title: inputValues.title,
		bio: inputValues.bio,
		location: inputValues.location,
		website: inputValues.website,
		orcid: normalizeOrcid(inputValues.orcid),
		github: inputValues.github,
		twitter: inputValues.twitter,
		facebook: inputValues.facebook,
		googleScholar: inputValues.googleScholar,
		gdprConsent: inputValues.gdprConsent,
		passwordDigest: 'sha512',
	};

	const userRegister = promisify(User.register.bind(User));
	const registeredUser = (await userRegister(newUser, inputValues.password)) as User;

	if (inputValues.subscribed) {
		subscribeUser(inputValues.email, 'be26e45660', ['Users']);
	}
	await Signup.update(
		{ completed: true },
		{
			where: { email, hash: inputValues.hash, completed: false },
		},
	);

	return registeredUser;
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
