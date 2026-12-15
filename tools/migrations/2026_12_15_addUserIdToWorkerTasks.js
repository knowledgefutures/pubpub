/**
 * Record who started a worker task. Every read of WorkerTasks selects this column, so it must exist
 * before the code that declares it is live. This only adds a column, so it is safe to run first, by
 * hand if need be:
 *
 *   ALTER TABLE "WorkerTasks" ADD COLUMN IF NOT EXISTS "userId" UUID;
 *
 * Running it again after that does nothing.
 */
export const up = async ({ sequelize }) => {
	await sequelize.query('ALTER TABLE "WorkerTasks" ADD COLUMN IF NOT EXISTS "userId" UUID');
};

export const down = async ({ sequelize }) => {
	await sequelize.query('ALTER TABLE "WorkerTasks" DROP COLUMN IF EXISTS "userId"');
};
