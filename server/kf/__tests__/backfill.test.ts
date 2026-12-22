import { vi } from 'vitest';

import { SpamTag, User } from 'server/models';
import { getSpamTagForUser, upsertSpamTag } from 'server/spamTag/userQueries';
import { modelize, setup, teardown } from 'stubstub';

import { type KfUserRow, parseD1Rows, planBans, planProfiles } from '../backfill';
import { applyKfBan, handleUserUpdated } from '../webhookHandlers';

const models = modelize`
	User plain {}
	User expired {}
	User spam {}
	User cleared {}
	User onlyHere {}
	User renamed {}
	User editedHere {}
	User nameless {}
`;

const NOW = Date.now();
const HOUR = 60 * 60 * 1000;

setup(beforeAll, async () => {
	await models.resolve();
	const tag = (user: User, status: 'confirmed-spam' | 'confirmed-not-spam') =>
		upsertSpamTag({ userId: user.id, status, skipKfAuthSync: true });
	await tag(models.spam, 'confirmed-spam');
	await tag(models.cleared, 'confirmed-not-spam');
	await tag(models.onlyHere, 'confirmed-spam');
});
teardown(afterAll);

const ban = (id: string, ban_expires: number | null = null): KfUserRow => ({
	id,
	banned: 1,
	ban_reason: 'spam',
	ban_expires,
});

const profile = (user: User, changes: Partial<KfUserRow>): KfUserRow => ({
	id: user.id,
	name: user.fullName,
	given_name: user.firstName,
	family_name: user.lastName,
	email: user.email,
	updated_at: NOW + HOUR,
	...changes,
});

const ids = (users: { id: string }[]) => users.map((u) => u.id);

describe('planBans', () => {
	it('bans only people PubPub has not decided about, and nobody on a second run', async () => {
		const rows = [
			ban(models.plain.id, NOW + HOUR),
			ban(models.expired.id, NOW - HOUR),
			ban(models.spam.id),
			ban(models.cleared.id),
			ban(crypto.randomUUID()),
			ban('not-a-uuid'),
		];
		const plan = await planBans(rows, NOW);
		expect(ids(plan.toBan.map((b) => b.user))).toEqual([models.plain.id]);
		expect(ids(plan.clearedHere)).toEqual([models.cleared.id]);
		expect(ids(plan.onlyBannedHere)).toContain(models.onlyHere.id);
		expect(ids(plan.onlyBannedHere)).not.toContain(models.spam.id);
		expect(plan).toMatchObject({ alreadyBanned: 1, notOnPubPub: 2, expired: 1 });

		await applyKfBan(models.plain.id, 'spam');
		expect((await getSpamTagForUser(models.plain.id))?.status).toEqual('confirmed-spam');
		expect((await planBans(rows, NOW)).toBan).toEqual([]);
		expect(await SpamTag.count({ where: { status: 'confirmed-not-spam' } })).toBeGreaterThan(0);
	});
});

describe('planProfiles', () => {
	it('takes emails from KF always, and names only when KF changed last', async () => {
		const { toUpdate, newerHere } = await planProfiles([
			profile(models.renamed, { given_name: 'New', name: 'New Name' }),
			profile(models.editedHere, {
				given_name: 'Old',
				email: 'Moved@example.org',
				updated_at: NOW - 24 * HOUR,
			}),
			profile(models.nameless, { given_name: null, family_name: null }),
		]);
		expect(ids(toUpdate.map((u) => u.user))).toEqual([models.renamed.id, models.editedHere.id]);
		expect(toUpdate[0].updates).toMatchObject({ firstName: 'New', fullName: 'New Name' });
		expect(toUpdate[1].updates).toEqual({ email: 'moved@example.org' });
		expect(ids(newerHere.map((u) => u.user))).toEqual([models.editedHere.id]);
	});
});

describe('handleUserUpdated', () => {
	it('keeps the names we have when KF has none', async () => {
		const { id, firstName, lastName } = models.nameless;
		const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
		await handleUserUpdated(
			{ userId: id, displayName: 'Mono', givenName: null, familyName: null },
			res,
		);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(await User.findOne({ where: { id } })).toMatchObject({
			firstName,
			lastName,
			fullName: 'Mono',
		});
	});
});

describe('parseD1Rows', () => {
	it('reads wrangler output and refuses rows without the columns', () => {
		const json = JSON.stringify([{ success: true, results: [{ id: 'a' }] }]);
		expect(parseD1Rows(json, ['id'])).toEqual([{ id: 'a' }]);
		expect(() => parseD1Rows(json, ['id', 'banned'])).toThrow('banned');
		expect(() => parseD1Rows('[]', ['id'])).toThrow();
	});
});
