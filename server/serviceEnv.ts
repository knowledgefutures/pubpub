/**
 * Which values each service is given.
 *
 * The app gets every value except `notApp`. The others get only the names
 * listed for them: a value one of them starts to read has to be added to its
 * list, or that service fails when it reads it.
 *
 * The proxy, db and rabbitmq get only their `deployServiceEnv` lists.
 *
 * The deploy reads these lists from infra/service-env.txt. After changing
 * this file, run `npx tsx tools/generateServiceEnv.ts`.
 */
import type { Env } from './envSchema';

/** Names read straight from process.env, which envSchema doesn't describe. */
export const outsideSchema = [
	'APP_URL',
	'AUTH_INTERNAL_API_URL',
	'OIDC_ISSUER_URL',
	'OIDC_ISSUER_INTERNAL_URL',
	'OIDC_CLIENT_ID',
	'OIDC_CLIENT_SECRET',
	'OIDC_ACCOUNT_URL',
	'OIDC_ROLE_CLAIM',
	'FASTLY_SERVICE_ID_DUQDUQ',
	'FASTLY_PURGE_TOKEN_DUQDUQ',
	'KF_WHISTLE_PROJECT',
	'KF_WHISTLE_ENVIRONMENT',
	'ACCESS_KEY',
	'CONVERT_BODY_LIMIT',
	'PAGE_TIMEOUT_MS',
	'CONVERTER_ACCESS_KEY_SHA256',
] as const;

/** Names no Node service reads: the proxy's, the database's and broker's, and those stack.yml interpolates. */
export const deployOnly = {
	ORIGIN_AUTH_SECRET:
		'Value the proxy requires in the X-Pubpub-Origin-Auth header; while unset it refuses every request but local ones',
	WORKER_REPLICAS: 'Number of worker replicas (default: 2)',
	POSTGRES_PASSWORD:
		'Password the db service sets up appuser with on an empty volume; keep it equal to the one in DATABASE_URL',
	RABBITMQ_DEFAULT_PASS:
		'Password the rabbitmq service sets up appuser with on an empty volume; keep it equal to the one in CLOUDAMQP_URL',
} as const;

/** Names nothing reads any more, kept from the app until their values are deleted. */
const retired = [
	'AWS_BACKUP_ACCESS_KEY_ID',
	'AWS_BACKUP_SECRET_ACCESS_KEY',
	'BACKUPS_SECRET',
] as const;

const deployOnlyNames = Object.keys(deployOnly) as (keyof typeof deployOnly)[];

type Name =
	| keyof Env
	| (typeof outsideSchema)[number]
	| keyof typeof deployOnly
	| (typeof retired)[number];

const everyService: Name[] = [
	'PUBPUB_PRODUCTION',
	'IS_DUQDUQ',
	'IS_QUBQUB',
	'DEBUG_LOG',
	'KF_WHISTLE_URL',
	'KF_WHISTLE_PROJECT',
	'KF_WHISTLE_ENVIRONMENT',
];

const database: Name[] = [
	'DATABASE_URL',
	'SEQUELIZE_MAX_CONNECTIONS',
	'SEQUELIZE_IDLE_TIMEOUT',
	'SEQUELIZE_ACQUIRE_TIMEOUT',
	'SEQUELIZE_MAX_USES',
	'LARGE_COMMUNITY_SLUGS',
];

const email: Name[] = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAILCHIMP_API_KEY'];

const cachePurge: Name[] = [
	'FASTLY_SERVICE_ID',
	'FASTLY_PURGE_TOKEN',
	'FASTLY_SERVICE_ID_DUQDUQ',
	'FASTLY_PURGE_TOKEN_DUQDUQ',
	'CLOUDFLARE_ZONE_TAG',
	'CLOUDFLARE_CACHE_PURGE_API_TOKEN',
	'CLOUDFRONT_ASSETS_DISTRIBUTION_ID',
];

const assets: Name[] = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'];

const archive: Name[] = ['AWS_ARCHIVE_ACCESS_KEY_ID', 'AWS_ARCHIVE_SECRET_ACCESS_KEY'];

/** Values the app is not given. */
export const notApp: readonly Name[] = [
	'S3_BACKUP_ENDPOINT',
	'S3_BACKUP_ACCESS_KEY',
	'S3_BACKUP_SECRET_KEY',
	'SENTRY_AUTH_TOKEN',
	...deployOnlyNames,
	...retired,
	'CONVERTER_ACCESS_KEY_SHA256',
];

/** Values the services that run no PubPub code are given. */
export const deployServiceEnv = {
	proxy: ['ORIGIN_AUTH_SECRET'],
	db: ['POSTGRES_PASSWORD'],
	rabbitmq: ['RABBITMQ_DEFAULT_PASS'],
} satisfies Record<string, Name[]>;

export const serviceEnv = {
	worker: [
		...everyService,
		...database,
		'CLOUDAMQP_URL',
		'CONVERTER_ACCESS_KEY',
		...email,
		...cachePurge,
		...assets,
		...archive,
		'PRIVATE_EXPORTS_BUCKET',
		'FIREBASE_SERVICE_ACCOUNT_BASE64',
		'JWT_SIGNING_SECRET',
		'AES_ENCRYPTION_KEY',
		'DOI_LOGIN_ID',
		'DOI_LOGIN_PASSWORD',
		'DOI_SUBMISSION_URL',
		'DATACITE_DEPOSIT_URL',
		'UNDERLAY_API_BASE_URL',
		'DEFAULT_QUEUE_TASK_PRIORITY',
		'WORKER_MAX_OLD_SPACE_MB',
		'FORCE_BASE_PUBPUB',
		'IMPORT_EXPORT_PAUSED',
		'ACCESS_KEY',
	],
	cron: [
		...everyService,
		...database,
		'CLOUDAMQP_URL',
		...email,
		...cachePurge,
		...assets,
		...archive,
		'FIREBASE_SERVICE_ACCOUNT_BASE64',
		'JWT_SIGNING_SECRET',
		'S3_BACKUP_ENDPOINT',
		'S3_BACKUP_ACCESS_KEY',
		'S3_BACKUP_SECRET_KEY',
		'S3_BACKUP_BUCKET',
		'S3_BACKUP_KEY_PREFIX',
		'SLACK_WEBHOOK_URL',
		'APP_URL',
		'AUTH_INTERNAL_API_URL',
		'SESSION_ENCRYPTION_KEY',
		'OIDC_ISSUER_URL',
		'OIDC_ISSUER_INTERNAL_URL',
		'OIDC_CLIENT_ID',
		'OIDC_CLIENT_SECRET',
		'OIDC_ACCOUNT_URL',
		'OIDC_ROLE_CLAIM',
		'NEW_ACCOUNT_LINK_COMMENT_WINDOW_MINUTES',
		'DEFAULT_QUEUE_TASK_PRIORITY',
		'FORCE_BASE_PUBPUB',
	],
	pubstash: [...everyService, 'ACCESS_KEY', 'CONVERT_BODY_LIMIT', 'PAGE_TIMEOUT_MS'],
	converter: ['CONVERTER_ACCESS_KEY_SHA256'],
} satisfies Record<string, Name[]>;

export type ListedService = keyof typeof serviceEnv;

export const isListedService = (service: string): service is ListedService =>
	Object.keys(serviceEnv).includes(service);

/** infra/service-env.txt: one `<service> <name>` line for each value, and `not-app <name>` for each the app is not given. */
export const serviceEnvFile = () =>
	[
		'# Made from server/serviceEnv.ts: do not edit.',
		'# Run `npx tsx tools/generateServiceEnv.ts` to regenerate.',
		...notApp.map((name) => `not-app ${name}`),
		...Object.entries(serviceEnv).flatMap(([service, names]) =>
			names.map((name) => `${service} ${name}`),
		),
		...Object.entries(deployServiceEnv).flatMap(([service, names]) =>
			names.map((name) => `${service} ${name}`),
		),
		'',
	].join('\n');
