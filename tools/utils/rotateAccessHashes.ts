import { QueryTypes, type Transaction } from 'sequelize';

import { sequelize } from 'server/sequelize';
import { generateAccessHash, generateHash } from 'utils/hashes';

type Options = {
	apply?: boolean;
	communityId?: string;
	unreleasedOnly?: boolean;
	batchSize?: number;
};

const tables = [
	{ name: 'Pubs', fields: ['viewHash', 'editHash', 'reviewHash', 'commentHash'] },
	{ name: 'Collections', fields: ['viewHash', 'editHash'] },
	{ name: 'Pages', fields: ['viewHash'] },
] as const;

const hasAnyHash = (fields: readonly string[]) =>
	fields.map((field) => `"${field}" IS NOT NULL`).join(' OR ');

const rotateTable = async (
	{ name, fields }: (typeof tables)[number],
	{ apply, communityId, unreleasedOnly, batchSize = 1000 }: Options,
	transaction: Transaction,
) => {
	const conditions = [
		`(${hasAnyHash(fields)})`,
		communityId && '"communityId" = :communityId',
		unreleasedOnly &&
			name === 'Pubs' &&
			'NOT EXISTS (SELECT FROM "Releases" WHERE "Releases"."pubId" = "Pubs"."id")',
	].filter(Boolean);
	const rows = await sequelize.query<{ id: string }>(
		`SELECT "id" FROM "${name}" WHERE ${conditions.join(' AND ')}`,
		{ type: QueryTypes.SELECT, replacements: { communityId }, transaction },
	);
	if (apply) {
		for (let start = 0; start < rows.length; start += batchSize) {
			const batch = rows.slice(start, start + batchSize);
			const columns = [
				batch.map((row) => row.id),
				...fields.map(() => batch.map(() => generateAccessHash())),
			];
			// biome-ignore lint/performance/noAwaitInLoops: one batch at a time, in one transaction
			await sequelize.query(
				`UPDATE "${name}" SET ${fields
					.map(
						(field) =>
							`"${field}" = CASE WHEN "${name}"."${field}" IS NULL THEN NULL ELSE "new"."${field}" END`,
					)
					.join(', ')}
				FROM unnest($1::uuid[], ${fields.map((_, i) => `$${i + 2}::text[]`).join(', ')})
					AS "new"("id", ${fields.map((field) => `"${field}"`).join(', ')})
				WHERE "${name}"."id" = "new"."id"`,
				{ bind: columns, transaction },
			);
		}
	}
	return rows.length;
};

/** Values that nothing needs any more; a new one is made on the next request. */
const clearTable = async (
	name: string,
	fields: string[],
	{ apply, communityId }: Options,
	transaction: Transaction,
) => {
	const where = `(${hasAnyHash(fields)})${communityId ? ' AND "id" = :communityId' : ''}`;
	const [{ count }] = await sequelize.query<{ count: number }>(
		`SELECT count(*)::int AS "count" FROM "${name}" WHERE ${where}`,
		{ type: QueryTypes.SELECT, replacements: { communityId }, transaction },
	);
	if (apply) {
		await sequelize.query(
			`UPDATE "${name}" SET ${fields.map((field) => `"${field}" = NULL`).join(', ')} WHERE ${where}`,
			{ replacements: { communityId }, transaction },
		);
	}
	return count;
};

export const rotateAccessHashes = (options: Options): Promise<Record<string, number>> =>
	sequelize.transaction(async (transaction) => {
		const counts: Record<string, number> = {};
		for (const table of tables) {
			if (options.unreleasedOnly && table.name !== 'Pubs') continue;
			// biome-ignore lint/performance/noAwaitInLoops: one table at a time, in one transaction
			counts[table.name] = await rotateTable(table, options, transaction);
		}
		counts.Communities = await clearTable(
			'Communities',
			['viewHash', 'editHash'],
			options,
			transaction,
		);
		if (!options.communityId) {
			counts.Users = await clearTable('Users', ['resetHash'], options, transaction);
			counts.Signups = await rotateSignups(options, transaction);
		}
		return counts;
	});

const rotateSignups = async ({ apply }: Options, transaction: Transaction) => {
	const rows = await sequelize.query<{ id: string }>(
		`SELECT "id" FROM "Signups" WHERE "completed" IS NOT TRUE AND "hash" IS NOT NULL`,
		{ type: QueryTypes.SELECT, transaction },
	);
	if (apply && rows.length) {
		await sequelize.query(
			`UPDATE "Signups" SET "hash" = "new"."hash"
			FROM unnest($1::uuid[], $2::text[]) AS "new"("id", "hash")
			WHERE "Signups"."id" = "new"."id"`,
			{ bind: [rows.map((row) => row.id), rows.map(() => generateHash())], transaction },
		);
	}
	return rows.length;
};
