import { z } from 'zod';

import { type Env, envSchema } from './envSchema';
import { isListedService, serviceEnv } from './serviceEnv';

type EnvKey = keyof Env;
type RawEnvSnapshot = Partial<Record<EnvKey, string | undefined>>;

export type { Env } from './envSchema';

export { envSchema } from './envSchema';

// A service other than the app is given only the values listed for it in
// serviceEnv.ts, so the required ones it is not given are left out of its check.
const service = process.env.PUBPUB_SERVICE;
if (service && service !== 'app' && !isListedService(service)) {
	throw new Error(`PUBPUB_SERVICE names no service: ${service}`);
}
const given = service && service !== 'app' ? new Set<string>(serviceEnv[service]) : null;
const withheldKeys = new Set<string>();

function schemaForService() {
	withheldKeys.clear();
	if (!given) {
		return envSchema;
	}
	const relaxed: Record<string, z.ZodTypeAny> = {};
	for (const [key, field] of Object.entries(envSchema.shape)) {
		if (!given.has(key) && process.env[key] === undefined && !field.isOptional()) {
			relaxed[key] = field.optional();
			withheldKeys.add(key);
		}
	}
	return envSchema.extend(relaxed);
}

function parseEnv() {
	try {
		return schemaForService().parse(process.env) as Env;
	} catch (e) {
		if (e instanceof z.ZodError) {
			console.error('Invalid environment variables:');
			for (const issue of e.issues) {
				console.error(`  ${issue.path.join('.')}: ${issue.message}`);
			}
			throw new Error('Environment validation failed. See above for details.');
		}
		throw e;
	}
}

const envKeys = Object.keys(envSchema.shape) as EnvKey[];
const envKeySet = new Set<string>(envKeys);

let parsedEnvCache: Env | null = null;
let rawEnvSnapshot: RawEnvSnapshot | null = null;

const createRawSnapshot = (): RawEnvSnapshot => {
	return envKeys.reduce<RawEnvSnapshot>((acc, key) => {
		acc[key] = process.env[key];
		return acc;
	}, {});
};

const hasRawEnvChanged = (): boolean => {
	if (!rawEnvSnapshot) {
		return true;
	}

	return envKeys.some((key) => process.env[key] !== rawEnvSnapshot?.[key]);
};

const parseAndCacheEnv = (): Env => {
	const parsedEnv = parseEnv();
	parsedEnvCache = parsedEnv;
	rawEnvSnapshot = createRawSnapshot();
	return parsedEnv;
};

const getParsedEnv = (): Env => {
	if (!parsedEnvCache || hasRawEnvChanged()) {
		return parseAndCacheEnv();
	}

	return parsedEnvCache;
};

const setProcessEnvValue = <K extends EnvKey>(key: K, value: Env[K]) => {
	if (value === undefined || value === null) {
		delete process.env[key];
		return;
	}

	process.env[key] = String(value);
};

export const refreshEnv = () => parseAndCacheEnv();

export const setEnv = <K extends EnvKey>(key: K, value: Env[K]) => {
	setProcessEnvValue(key, value);
	parsedEnvCache = null;
	rawEnvSnapshot = null;
};

export const env: Env = new Proxy({} as Env, {
	get: (_, property) => {
		if (typeof property !== 'string' || !envKeySet.has(property)) {
			return undefined;
		}

		const parsedEnv = getParsedEnv();
		if (withheldKeys.has(property)) {
			throw new Error(
				`${property} is not given to the ${service} service. Add it to that service's list in server/serviceEnv.ts.`,
			);
		}
		return parsedEnv[property as EnvKey];
	},
	set: (_, property, value) => {
		if (typeof property !== 'string' || !envKeySet.has(property)) {
			return false;
		}

		setEnv(property as EnvKey, value as Env[EnvKey]);
		return true;
	},
	has: (_, property) => {
		return typeof property === 'string' && envKeySet.has(property);
	},
	ownKeys: () => envKeys as string[],
	getOwnPropertyDescriptor: (_, property) => {
		if (typeof property !== 'string' || !envKeySet.has(property)) {
			return undefined;
		}

		return {
			enumerable: true,
			configurable: true,
			writable: true,
			value: getParsedEnv()[property as EnvKey],
		};
	},
});
