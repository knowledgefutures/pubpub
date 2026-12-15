import type { Event } from '@sentry/node';

import * as Sentry from '@sentry/node';
import os from 'os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { scrubBreadcrumb, scrubbedReportOptions, scrubEvent } from 'utils/scrubErrorReport';

const secret = 'sk_test_0123456789abcdef';

beforeAll(() => {
	process.env.SCRUB_TEST_SECRET = secret;
	process.env.SCRUB_TEST_SHORT = 'short';
});

afterAll(() => {
	delete process.env.SCRUB_TEST_SECRET;
	delete process.env.SCRUB_TEST_SHORT;
});

describe('scrubEvent', () => {
	it('redacts env values and tmp paths', () => {
		const tmpFile = `${os.tmpdir()}/import-1/secret.yaml`;
		const event = scrubEvent({
			message: `token ${secret} in ${tmpFile}`,
			exception: {
				values: [{ type: 'Error', value: `ENOENT: open '/tmp/x/y.md' ${secret}` }],
			},
			tags: { source: secret },
			extra: { note: `uses short and ${process.env.NODE_ENV}` },
		});
		expect(event.message).toBe('token [redacted] in <tmp>');
		expect(event.exception?.values?.[0].value).toBe("ENOENT: open '<tmp>' [redacted]");
		expect(event.tags).toEqual({ source: '[redacted]' });
		expect(event.extra).toEqual({ note: `uses short and ${process.env.NODE_ENV}` });
	});

	it('keeps only a few request fields', () => {
		const event = scrubEvent({
			request: {
				method: 'POST',
				url: 'https://user:pass@pubpub.org/api/login?token=abc#x',
				data: '{"password":"hunter2"}',
				query_string: 'token=abc',
				cookies: { 'connect.sid': 'session' },
				env: { REMOTE_ADDR: '1.2.3.4' },
				headers: {
					Host: 'pubpub.org',
					'User-Agent': 'test',
					Cookie: 'connect.sid=session',
					Authorization: 'Bearer abc',
					'X-Access-Key': 'abc',
				},
			},
			user: { id: 'u1', email: 'a@b.c', ip_address: '1.2.3.4' },
		});
		expect(event.request).toEqual({
			method: 'POST',
			url: 'https://pubpub.org/api/login',
			headers: { Host: 'pubpub.org', 'User-Agent': 'test' },
		});
		expect(event.user).toEqual({ id: 'u1' });
	});

	it('drops payloads from extra, contexts and stack frames', () => {
		const event = scrubEvent({
			extra: { method: 'POST', body: { html: '<p>doc</p>' }, files: ['a.docx'], size: 3 },
			contexts: {
				os: { name: 'linux' },
				transactionMetadata: { steps: '[...]' },
				trace: { trace_id: 't', span_id: 's', data: { query: 'q' } },
			},
			exception: {
				values: [
					{
						value: 'boom',
						stacktrace: { frames: [{ filename: 'a.js', vars: { file: 'contents' } }] },
					},
				],
			},
		});
		expect(event.extra).toEqual({ method: 'POST', size: 3 });
		expect(event.contexts).toEqual({
			os: { name: 'linux' },
			trace: { trace_id: 't', span_id: 's' },
		});
		expect(event.exception?.values?.[0].stacktrace?.frames).toEqual([{ filename: 'a.js' }]);
	});

	it('caps long messages', () => {
		const event = scrubEvent({
			message: 'x'.repeat(5000),
			exception: { values: [{ value: 'y'.repeat(5000) }] },
			extra: { long: 'z'.repeat(5000) },
		});
		expect(event.message!.length).toBeLessThanOrEqual(1001);
		expect(event.exception?.values?.[0].value!.length).toBeLessThanOrEqual(1001);
		expect((event.extra!.long as string).length).toBeLessThanOrEqual(251);
	});

	it('removes values from SQL and queries from spans', () => {
		const event = scrubEvent({
			type: 'transaction',
			spans: [
				{
					op: 'db',
					description: `UPDATE "Docs" SET "content" = '{"it''s":"a doc"}' WHERE "id" = 4`,
				},
				{
					op: 'http.client',
					description: 'GET https://example.com/a',
					data: { url: 'https://example.com/a?sig=1', 'http.query': 'sig=1' },
				},
			] as any,
		} as Event);
		expect(event.spans).toMatchObject([
			{ description: `UPDATE "Docs" SET "content" = '?' WHERE "id" = 4` },
			{ data: { url: 'https://example.com/a' } },
		]);
		expect((event.spans as any)[1].data).not.toHaveProperty('http.query');
	});
});

describe('scrubBreadcrumb', () => {
	it('drops converter console output', () => {
		expect(
			scrubBreadcrumb({ category: 'console', message: '[converter] pandoc failed: stderr' }),
		).toBeNull();
		expect(scrubBreadcrumb({ category: 'console', message: `[app] ${secret}` })).toEqual({
			category: 'console',
			message: '[app] [redacted]',
		});
	});

	it('strips queries from request urls', () => {
		expect(
			scrubBreadcrumb({
				category: 'http',
				data: {
					url: 'https://s3.amazonaws.com/b/k?X-Amz-Signature=abc',
					method: 'GET',
					'http.query': 'X-Amz-Signature=abc',
				},
			}),
		).toEqual({
			category: 'http',
			message: undefined,
			data: { url: 'https://s3.amazonaws.com/b/k', method: 'GET' },
		});
	});
});

describe('scrubbedReportOptions', () => {
	it('scrubs what the SDK sends and leaves console output out', async () => {
		const sent: Event[] = [];
		Sentry.init({
			dsn: 'https://public@example.com/1',
			transport: () => ({
				send: async (envelope: any) => {
					for (const [header, item] of envelope[1]) {
						if (header.type === 'event') {
							sent.push(item);
						}
					}
					return {};
				},
				flush: async () => true,
			}),
			...scrubbedReportOptions(),
		});
		const integrations = (Sentry.getClient() as any)._integrations;
		expect(integrations).not.toHaveProperty('Console');
		expect(integrations).not.toHaveProperty('LocalVariables');

		console.info(`[app] ${secret}`);
		Sentry.addBreadcrumb({ category: 'console', message: '[converter] stderr' });
		Sentry.addBreadcrumb({ category: 'app', message: `saw ${secret}` });
		Sentry.captureException(new Error(`failed with ${secret} ${'ab '.repeat(700)}`), {
			extra: { body: { password: 'hunter2' } },
		});
		await Sentry.flush(2000);
		await Sentry.close();

		expect(sent).toHaveLength(1);
		const [event] = sent;
		expect(event.exception?.values?.[0].value).toMatch(
			/^failed with \[redacted\] (ab )+a?b?…$/,
		);
		expect(event.exception?.values?.[0].value!.length).toBeLessThanOrEqual(1001);
		expect(event.extra).toEqual({});
		expect(event.breadcrumbs).toEqual([
			expect.objectContaining({ category: 'app', message: 'saw [redacted]' }),
		]);
	});
});
