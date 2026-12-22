/*
backfillKfUsers -- apply the bans and profile changes KF's webhooks didn't deliver

usage, with the --json output of a wrangler d1 query:
  pnpm run tools-prod backfillKfUsers --bans=<file>              # every banned user; dry run
  pnpm run tools-prod backfillKfUsers --bans=<file> --execute
  pnpm run tools-prod backfillKfUsers --profiles=<file>          # names and emails; dry run
  pnpm run tools-prod backfillKfUsers --profiles=<file> --execute

Safe to run again. Nothing is sent back to KF.
*/
/** biome-ignore-all lint/suspicious/noConsole: cli script needs terminal logs */
/** biome-ignore-all lint/performance/noAwaitInLoops: one user at a time */

import { readFileSync } from 'fs';

import { parseD1Rows, planBans, planProfiles } from 'server/kf/backfill';
import { applyKfBan } from 'server/kf/webhookHandlers';
import { getAffiliationForUserIds } from 'server/spamTag/userDashboard';
import { finishDeferredTasks } from 'server/utils/deferred';
import { purgeSurrogateTag } from 'utils/caching/purge';

const arg = (name: string) =>
	process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const execute = process.argv.includes('--execute');

const list = (title: string, lines: string[]) => {
	console.log(`\n${title}: ${lines.length}`);
	for (const line of lines) console.log(`  ${line}`);
};

const applyEach = async <T extends { user: { id: string } }>(
	items: T[],
	apply: (item: T) => Promise<unknown>,
) => {
	const done: string[] = [];
	let failed = 0;
	for (const item of items) {
		try {
			await apply(item);
			done.push(item.user.id);
		} catch (err: any) {
			failed++;
			console.error(`failed ${item.user.id}: ${err?.errors?.[0]?.message ?? err?.message}`);
		}
	}
	console.log(`\napplied ${done.length}, failed ${failed}`);
	if (failed > 0) process.exitCode = 1;
	return done;
};

/** upsertSpamTag only schedules its purges, and this process exits before they would run. */
const purgeCommunitiesOf = async (userIds: string[]) => {
	if (userIds.length === 0) return;
	const affiliations = await getAffiliationForUserIds(userIds);
	const subdomains = new Set([...affiliations.values()].flatMap((a) => a.communitySubdomains));
	for (const subdomain of subdomains) {
		await purgeSurrogateTag(`${subdomain}.pubpub.org`).catch((err) =>
			console.error(err.message),
		);
	}
	console.log(`purged ${subdomains.size} communities`);
};

const backfillBans = async (path: string) => {
	const rows = parseD1Rows(readFileSync(path, 'utf8'), [
		'id',
		'banned',
		'ban_reason',
		'ban_expires',
	]);
	const plan = await planBans(rows);
	list(
		'to ban',
		plan.toBan.map(({ user, reason }) => `${user.id} ${user.slug} (${reason ?? 'no reason'})`),
	);
	list(
		'banned by KF, marked not spam here (left alone)',
		plan.clearedHere.map((user) => `${user.id} ${user.slug}`),
	);
	list(
		'spam here, not banned by KF or no KF account (left alone)',
		plan.onlyBannedHere.map((user) => `${user.id} ${user.slug}`),
	);
	console.log(
		`\nalready spam here ${plan.alreadyBanned}, not on PubPub ${plan.notOnPubPub}, ban expired ${plan.expired}`,
	);
	if (!execute) return;
	const banned = await applyEach(plan.toBan, ({ user, reason }) => applyKfBan(user.id, reason));
	await purgeCommunitiesOf(banned);
};

const backfillProfiles = async (path: string) => {
	const rows = parseD1Rows(readFileSync(path, 'utf8'), [
		'id',
		'name',
		'given_name',
		'family_name',
		'email',
		'updated_at',
	]);
	const { toUpdate, newerHere } = await planProfiles(rows);
	const describe = ({ user, updates }: (typeof toUpdate)[number]) =>
		`${user.id} ${Object.entries(updates)
			.map(([key, value]) => `${key}: ${user[key]} -> ${value}`)
			.join(', ')}`;
	list('to update', toUpdate.map(describe));
	list('name changed here since (left alone)', newerHere.map(describe));
	if (!execute) return;
	await applyEach(toUpdate, ({ user, updates }) => user.update(updates));
	// the User hooks purge; a failed purge never settles, so don't wait for it forever
	await Promise.race([
		finishDeferredTasks(),
		new Promise((resolve) => setTimeout(resolve, 60_000)),
	]);
};

async function main() {
	const bans = arg('bans');
	const profiles = arg('profiles');
	if (Boolean(bans) === Boolean(profiles)) {
		throw new Error('give one of --bans=<file> or --profiles=<file>');
	}
	if (bans) await backfillBans(bans);
	if (profiles) await backfillProfiles(profiles);
	if (!execute) console.log('\ndry run: nothing changed. Pass --execute to apply.');
}

main()
	.then(() => process.exit())
	.catch((err) => {
		console.error(err);
		process.exit(1);
	});
