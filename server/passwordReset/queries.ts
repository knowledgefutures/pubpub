import type * as types from 'types';

import { promisify } from 'util';

import { User } from 'server/models';
import { sendPasswordResetEmail } from 'server/utils/email';
import { communityUrl } from 'utils/canonicalUrls';
import { findCommunityByHostname } from 'utils/ensureUserIsCommunityAdmin';
import { isDuqDuq } from 'utils/environment';
import { generateHash } from 'utils/hashes';

type CreatePasswordResetInputValues = {
	email: string;
};

type UpdatePasswordResetInputValues = {
	resetHash: unknown;
	slug: unknown;
	password: string;
};

const getResetBaseUrl = async (hostname: string) => {
	const community = await findCommunityByHostname(hostname);
	if (community) {
		return communityUrl(community);
	}
	return isDuqDuq() ? 'https://www.duqduq.org' : 'https://www.pubpub.org';
};

export const createPasswordReset = (
	inputValues: CreatePasswordResetInputValues,
	user: types.User,
	hostname: string,
) => {
	const email = inputValues.email;

	return User.findOne({
		where: email ? { email } : { id: user.id },
	})
		.then((userData) => {
			if (!userData) {
				throw new Error("User doesn't exist");
			}

			const updateData = {
				resetHash: generateHash(),
				resetHashExpiration: new Date(Date.now() + 1000 * 60 * 60 * 24), // Expires in 24 hours.
			};
			return User.update(updateData, {
				where: { id: userData.id },
				returning: true,
				individualHooks: true,
			});
		})
		.then(async (updatedUserData) => {
			const updatedUser = updatedUserData[1][0];
			const baseUrl = await getResetBaseUrl(hostname);
			return sendPasswordResetEmail({
				toEmail: updatedUser.email,
				resetUrl: `${baseUrl}/password-reset/${updatedUser.resetHash}/${updatedUser.slug}`,
			});
		});
};

export const updatePasswordReset = async (inputValues: UpdatePasswordResetInputValues) => {
	const { resetHash, slug } = inputValues;
	if (typeof resetHash !== 'string' || !resetHash || typeof slug !== 'string' || !slug) {
		throw new Error('Invalid reset hash');
	}
	const currentTime = Date.now();

	const userData = await User.findOne({ where: { resetHash, slug } });
	if (!userData) {
		throw new Error("User doesn't exist");
	}
	if (!userData.resetHashExpiration || Number(userData.resetHashExpiration) < currentTime) {
		throw new Error('Hash is expired');
	}

	/* Promisify the setPassword function, and use .update to match API convention */
	const setPassword = promisify(userData.setPassword.bind(userData));
	const passwordResetData = await setPassword(inputValues.password);
	return User.update(
		{
			hash: passwordResetData?.dataValues.hash,
			salt: passwordResetData?.dataValues.salt,
			resetHash: null,
			resetHashExpiration: new Date(currentTime),
			passwordDigest: 'sha512',
		},
		{ where: { id: userData.id } },
	);
};
