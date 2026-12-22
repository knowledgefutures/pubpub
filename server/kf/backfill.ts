/** Works out what PubPub missed while KF's webhooks weren't arriving (tools/backfillKfUsers). */

import { Op } from 'sequelize';
import { z } from 'zod';

import { SpamTag, User } from 'server/models';

import { kfProfileUpdates } from './webhookHandlers';

/** A row of the console's `user` table, as `wrangler d1 execute --json` prints it. */
export type KfUserRow = {
	id: string;
	name?: string | null;
	given_name?: string | null;
	family_name?: string | null;
	email?: string | null;
	banned?: number | null;
	ban_reason?: string | null;
	ban_expires?: number | null;
	updated_at?: number | null;
};

const BATCH_SIZE = 500;

/** The rows in `wrangler d1 execute --json` output. Throws on anything else. */
export function parseD1Rows(json: string, columns: (keyof KfUserRow)[]): KfUserRow[] {
	const parsed = JSON.parse(json);
	const result = Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : null;
	if (!result?.success || !Array.isArray(result.results)) {
		throw new Error('not the --json output of one wrangler d1 execute command');
	}
	for (const row of result.results) {
		const missing = columns.filter((column) => !(column in row));
		if (missing.length > 0) throw new Error(`rows have no ${missing.join(', ')}`);
	}
	return result.results;
}

async function findUsers(kfIds: string[]) {
	const users = new Map<string, User>();
	// Postgres refuses to compare a uuid column with anything else
	const ids = kfIds.filter((id) => z.string().uuid().safeParse(id).success);
	for (let i = 0; i < ids.length; i += BATCH_SIZE) {
		// biome-ignore lint/performance/noAwaitInLoops: one batch at a time
		const batch = await User.findAll({
			where: { id: { [Op.in]: ids.slice(i, i + BATCH_SIZE) } },
			include: [{ model: SpamTag, as: 'spamTag' }],
		});
		for (const user of batch) users.set(user.id, user);
	}
	return users;
}

/** Sorts KF's banned users by what PubPub should do. `rows` must be every banned user. */
export async function planBans(rows: KfUserRow[], now = Date.now()) {
	const banned = rows.filter((r) => r.banned && (!r.ban_expires || r.ban_expires > now));
	const users = await findUsers(banned.map((r) => r.id));

	const toBan: { user: User; reason: string | null }[] = [];
	const clearedHere: User[] = [];
	let alreadyBanned = 0;
	let notOnPubPub = 0;
	for (const row of banned) {
		const user = users.get(row.id);
		const status = user?.spamTag?.status;
		if (!user) notOnPubPub++;
		else if (status === 'confirmed-spam') alreadyBanned++;
		else if (status === 'confirmed-not-spam') clearedHere.push(user);
		else toBan.push({ user, reason: row.ban_reason ?? null });
	}

	const bannedIds = new Set(banned.map((r) => r.id));
	const spamHere = await User.findAll({
		attributes: ['id', 'slug'],
		include: [
			{ model: SpamTag, as: 'spamTag', where: { status: 'confirmed-spam' }, required: true },
		],
	});
	const onlyBannedHere = spamHere.filter((user) => !bannedIds.has(user.id));

	return {
		toBan,
		clearedHere,
		onlyBannedHere,
		alreadyBanned,
		notOnPubPub,
		expired: rows.length - banned.length,
	};
}

type ProfileUpdates = ReturnType<typeof kfProfileUpdates>;

/**
 * Finds names and emails that differ from KF's. People can edit their name here too, so a name
 * is only taken from KF when KF's row changed last; the others are in `newerHere`.
 */
export async function planProfiles(rows: KfUserRow[]) {
	const users = await findUsers(rows.map((r) => r.id));
	const toUpdate: { user: User; updates: ProfileUpdates }[] = [];
	const newerHere: { user: User; updates: ProfileUpdates }[] = [];
	for (const row of rows) {
		const user = users.get(row.id);
		if (!user) continue;
		const all = kfProfileUpdates(user, {
			displayName: row.name,
			givenName: row.given_name,
			familyName: row.family_name,
			email: row.email,
		});
		const { email, ...names } = Object.fromEntries(
			Object.entries(all).filter(([key, value]) => user[key] !== value),
		) as ProfileUpdates;
		const nameChanged = Boolean(names.fullName || names.firstName || names.lastName);
		const kfIsNewer = (row.updated_at ?? 0) > new Date(user.updatedAt).getTime();

		const updates = { ...(email && { email }), ...(nameChanged && kfIsNewer && names) };
		if (Object.keys(updates).length > 0) toUpdate.push({ user, updates });
		if (nameChanged && !kfIsNewer) newerHere.push({ user, updates: names });
	}
	return { toUpdate, newerHere };
}
