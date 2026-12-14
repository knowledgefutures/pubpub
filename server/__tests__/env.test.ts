import { afterEach, describe, expect, it, vi } from 'vitest';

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
		expect(() => env.SESSION_SECRET).toThrow('infra/deploy-remote.sh');
	});

	it('still rejects a value that is given but invalid', async () => {
		vi.resetModules();
		vi.stubEnv('PUBPUB_SERVICE', 'worker');
		vi.stubEnv('DATABASE_URL', 'not a url');
		const env = await loadEnv();
		expect(() => env.SMTP_HOST).toThrow('Environment validation failed');
	});
});
