import { User } from 'server/models';
import { upsertSpamTag } from 'server/spamTag/userQueries';
import { deleteSessionsByKfSessionId, deleteSessionsForUser } from 'server/utils/session';

type KfProfile = {
	displayName?: string | null;
	givenName?: string | null;
	familyName?: string | null;
	email?: string | null;
};

/** The columns a KF profile sets. KF sends null for a name it doesn't have; ours are required. */
export function kfProfileUpdates(
	user: Pick<User, 'firstName' | 'lastName'>,
	{ displayName, givenName, familyName, email }: KfProfile,
) {
	const updates: Partial<
		Pick<User, 'fullName' | 'firstName' | 'lastName' | 'initials' | 'email'>
	> = {};
	if (displayName) updates.fullName = displayName;
	if (givenName) updates.firstName = givenName;
	if (familyName) updates.lastName = familyName;
	if (email) updates.email = email.toLowerCase();

	if (displayName || givenName || familyName) {
		const first = givenName || user.firstName || '';
		const last = familyName || user.lastName || '';
		if (first || last) {
			updates.initials = `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
		}
	}
	return updates;
}

/** Marks a user KF has banned as spam, without telling KF. */
export function applyKfBan(userId: string, banReason?: string | null) {
	return upsertSpamTag({
		userId,
		status: 'confirmed-spam',
		fields: {
			manuallyMarkedBy: [
				{
					userId: 'kf-auth',
					userName: banReason ? `KF Auth: ${banReason}` : 'KF Auth (external ban)',
					at: new Date().toISOString(),
				},
			],
		},
		skipKfAuthSync: true,
	});
}

export async function handleUserUpdated(data: any, res: any) {
	const { userId, givenName, familyName, displayName, email, image, role } = data;

	if (!userId) {
		return res.status(400).json({ error: 'userId is required' });
	}

	const user = await User.findOne({ where: { id: userId } });
	if (!user) {
		return res.status(404).json({ error: 'User not found' });
	}

	const updates: Record<string, any> = kfProfileUpdates(user, {
		displayName,
		givenName,
		familyName,
		email,
	});
	if (image !== undefined) updates.avatar = image;
	// Sign-in grants superadmin; this only takes it away.
	if (role !== undefined && role !== 'admin') updates.isSuperAdmin = false;

	// Sessions are stored under the email address.
	if (updates.email !== undefined && user.email && updates.email !== user.email) {
		await deleteSessionsForUser(user.email);
	}

	if (Object.keys(updates).length > 0) {
		await user.update(updates);
	}

	return res.status(200).json({ ok: true });
}

export async function handleUserBanned(data: any, res: any) {
	const { userId, banReason } = data;

	if (!userId) {
		return res.status(400).json({ error: 'userId is required' });
	}

	const user = await User.findOne({ where: { id: userId } });
	if (!user) {
		return res.status(404).json({ error: 'User not found' });
	}

	await applyKfBan(userId, banReason);

	return res.status(200).json({ ok: true });
}

export async function handleUserUnbanned(data: any, res: any) {
	const { userId } = data;

	if (!userId) {
		return res.status(400).json({ error: 'userId is required' });
	}

	const user = await User.findOne({ where: { id: userId } });
	if (!user) {
		return res.status(404).json({ error: 'User not found' });
	}

	await upsertSpamTag({
		userId,
		status: 'confirmed-not-spam',
		skipKfAuthSync: true,
	});

	return res.status(200).json({ ok: true });
}

export async function handleUserSessionsRevoked(data: any, res: any) {
	const { userId } = data;

	if (!userId) {
		return res.status(400).json({ error: 'userId is required' });
	}

	const user = await User.findOne({ where: { id: userId } });
	if (!user) {
		return res.status(200).json({ ok: true, skipped: 'user not found' });
	}

	if (user.email) {
		await deleteSessionsForUser(user.email);
	}

	return res.status(200).json({ ok: true });
}

/**
 * A single kf-auth session was revoked (user revoked a device from the
 * Security page, signed out, etc.). Delete exactly the local sessions
 * that were minted from it — they're stamped with the kf-auth session
 * id (the ID token's `sid` claim) at login.
 */
export async function handleSessionRevoked(data: any, res: any) {
	const { sessionId } = data;

	if (!sessionId) {
		return res.status(400).json({ error: 'sessionId is required' });
	}

	const deleted = await deleteSessionsByKfSessionId(sessionId);

	return res.status(200).json({ ok: true, deleted });
}
