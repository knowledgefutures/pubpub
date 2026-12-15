import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { envSchema } from 'server/envSchema';
import { deployOnly, notApp, outsideSchema, serviceEnv, serviceEnvFile } from 'server/serviceEnv';

const loadEnv = async () => (await import('server/env')).env;

describe('env for a service that gets only some values', () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.resetModules();
	});

	it('requires every value when no service is named', async () => {
		vi.resetModules();
		vi.stubEnv('SMTP_PASS', undefined);
		const env = await loadEnv();
		expect(() => env.DATABASE_URL).toThrow('Environment validation failed');
	});

	it('requires every value in the app', async () => {
		vi.resetModules();
		vi.stubEnv('PUBPUB_SERVICE', 'app');
		vi.stubEnv('SMTP_PASS', undefined);
		const env = await loadEnv();
		expect(() => env.DATABASE_URL).toThrow('Environment validation failed');
	});

	it('starts without a withheld value, and says so when it is read', async () => {
		vi.resetModules();
		vi.stubEnv('PUBPUB_SERVICE', 'pubstash');
		vi.stubEnv('SMTP_PASS', undefined);
		vi.stubEnv('SESSION_SECRET', undefined);
		const env = await loadEnv();
		expect(env.DATABASE_URL).toBe(process.env.DATABASE_URL);
		expect(env.S3_BACKUP_KEY_PREFIX).toBe('pg-backups');
		expect(() => env.SMTP_PASS).toThrow('SMTP_PASS is not given to the pubstash service');
		expect(() => env.SESSION_SECRET).toThrow('server/serviceEnv.ts');
	});

	it('requires the values a service is listed for', async () => {
		vi.resetModules();
		vi.stubEnv('PUBPUB_SERVICE', 'pubstash');
		vi.stubEnv('AWS_ACCESS_KEY_ID', undefined);
		const env = await loadEnv();
		expect(() => env.NODE_ENV).toThrow('Environment validation failed');
	});

	it.each(
		Object.keys(serviceEnv),
	)('starts the %s service on its own values alone', async (service) => {
		vi.resetModules();
		const listed = new Set<string>(serviceEnv[service]);
		for (const key of Object.keys(envSchema.shape)) {
			if (!listed.has(key) && key !== 'NODE_ENV') {
				vi.stubEnv(key, undefined);
			}
		}
		vi.stubEnv('PUBPUB_SERVICE', service);
		const env = await loadEnv();
		expect(env.NODE_ENV).toBe('test');
	});

	it('refuses a service it has no list for', async () => {
		vi.resetModules();
		vi.stubEnv('PUBPUB_SERVICE', 'toString');
		await expect(loadEnv()).rejects.toThrow('names no service');
	});

	it('still rejects a value that is given but invalid', async () => {
		vi.resetModules();
		vi.stubEnv('PUBPUB_SERVICE', 'worker');
		vi.stubEnv('DATABASE_URL', 'not a url');
		const env = await loadEnv();
		expect(() => env.SMTP_HOST).toThrow('Environment validation failed');
	});
});

describe('the lists of values each service gets', () => {
	it('match infra/service-env.txt', () => {
		const file = fs.readFileSync(path.join(__dirname, '../../infra/service-env.txt'), 'utf8');
		// Stale? Run `npx tsx tools/generateServiceEnv.ts`.
		expect(file).toBe(serviceEnvFile());
	});

	it('name each value once', () => {
		for (const names of [notApp, ...Object.values(serviceEnv)]) {
			expect(new Set(names).size).toBe(names.length);
		}
	});

	it('keep outsideSchema and deployOnly to names the schema does not have', () => {
		expect(outsideSchema.filter((name) => name in envSchema.shape)).toEqual([]);
		expect(Object.keys(deployOnly).filter((name) => name in envSchema.shape)).toEqual([]);
	});
});
