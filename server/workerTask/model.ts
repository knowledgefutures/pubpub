import type { CreationOptional, InferAttributes, InferCreationAttributes } from 'sequelize';

import type { SerializedModel } from 'types';

import {
	AllowNull,
	Column,
	DataType,
	Default,
	Index,
	Model,
	PrimaryKey,
	Table,
} from 'sequelize-typescript';

@Table
export class WorkerTask extends Model<
	InferAttributes<WorkerTask>,
	InferCreationAttributes<WorkerTask>
> {
	public declare toJSON: <M extends Model>(this: M) => SerializedModel<M>;

	@Default(DataType.UUIDV4)
	@PrimaryKey
	@Column(DataType.UUID)
	declare id: CreationOptional<string>;

	@AllowNull(false)
	@Index({ name: 'worker_tasks_created_at_type', using: 'BTREE' })
	@Column(DataType.TEXT)
	declare type: string;

	// TODO: Add validation for input and enrich with type information
	@Column(DataType.JSONB)
	declare input: object | null;

	@Column(DataType.BOOLEAN)
	declare isProcessing: boolean | null;

	@Column(DataType.INTEGER)
	declare attemptCount: number | null;

	// TODO: Add validation for error and enrich with type information
	@Column(DataType.JSONB)
	declare error: string | null;

	// TODO: Add validation for output and enrich with type information
	@Column(DataType.JSONB)
	declare output: object | null;

	@Column(DataType.INTEGER)
	declare priority: number | null;

	/** Who started the task; only they can read it, except pub exports. */
	@Column(DataType.UUID)
	declare userId: CreationOptional<string | null>;

	@Index({ name: 'worker_tasks_created_at_type', using: 'BTREE' })
	declare createdAt: CreationOptional<Date>;
}
