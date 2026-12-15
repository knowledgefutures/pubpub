import type http from 'http';
import type { AddressInfo } from 'net';

import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ConversionError, convertBibliography, convertDocument } from '../client';
import { conversionErrorMessage } from '../protocol';
import { redactForLog, runTool, toolEnv } from '../run';
import { createConverterServer } from '../server';

let dir: string;

beforeAll(async () => {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), 'converter-test-'));
});

afterAll(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

const writeFile = async (name: string, content: string) => {
	const filePath = path.join(dir, name);
	await fs.writeFile(filePath, content);
	return filePath;
};

describe('runTool', () => {
	it('gives tools only PATH, HOME and LANG', () => {
		expect(Object.keys(toolEnv('/tmp/job')).sort()).toEqual(['HOME', 'LANG', 'PATH']);
	});

	it('kills a tool that runs past its deadline', async () => {
		const result = await runTool('pandoc', ['-f', 'markdown', '-t', 'json'], {
			cwd: dir,
			timeoutMs: 1,
			stdin: 'word '.repeat(200000),
		});
		expect(result).toEqual({ ok: false, reason: 'timed_out' });
	});

	it('logs stderr and keeps it out of the result', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const result = await runTool('pandoc', ['-f', 'html', '-t', 'json', 'missing-file.html'], {
			cwd: dir,
			timeoutMs: 20000,
		});
		expect(result).toEqual({ ok: false, reason: 'failed' });
		expect(String(log.mock.calls[0])).toContain('missing-file.html');
		log.mockRestore();
	});

	it('masks values and long tokens in logs', () => {
		expect(
			redactForLog(
				'DATABASE_URL=postgres://u:p@h/db token abcdefghijklmnopqrstuvwxyz0123456789',
			),
		).toEqual('DATABASE_URL=[redacted] token [redacted]');
	});
});

describe('converter server', () => {
	let server: http.Server;
	let url: string;
	let workRoot: string;

	beforeAll(async () => {
		workRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'converter-work-'));
		server = createConverterServer({ workRoot });
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	afterAll(async () => {
		await new Promise((resolve) => server.close(resolve));
		await fs.rm(workRoot, { recursive: true, force: true });
	});

	const post = async (request: unknown, files: [string, string][] = []) => {
		const form = new FormData();
		form.set('request', JSON.stringify(request));
		for (const [name, content] of files) {
			form.append('file', new Blob([content]), name);
		}
		const response = await fetch(`${url}/convert`, { method: 'POST', body: form });
		return { status: response.status, body: await response.text() };
	};

	const markdown = { op: 'document', format: 'markdown+tex_math_dollars', document: 'doc.md' };

	it('refuses metadata fields it does not know', async () => {
		for (const key of ['csl', 'citation-style', 'bibliography', 'citation-abbreviations']) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			const response = await post({ ...markdown, metadata: { [key]: '/etc/hostname' } }, [
				['doc.md', 'hi'],
			]);
			expect(response).toEqual({ status: 400, body: '{"error":"bad_request"}' });
		}
	});

	it('refuses unknown operations and options', async () => {
		const requests = [
			{ op: 'shell', command: 'ls' },
			{ ...markdown, format: 'docx' },
			{ ...markdown, args: ['--lua-filter=x.lua'] },
		];
		for (const request of requests) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			expect((await post(request, [['doc.md', 'hi']])).status).toEqual(400);
		}
	});

	it('refuses file names it did not expect', async () => {
		const cases: [unknown, [string, string][]][] = [
			[{ ...markdown, document: '../doc.md' }, [['../doc.md', 'hi']]],
			[markdown, [['metadata.json', '{}']]],
			[markdown, []],
		];
		for (const [request, files] of cases) {
			// biome-ignore lint/performance/noAwaitInLoops: one request at a time
			expect(await post(request, files)).toEqual({
				status: 400,
				body: '{"error":"bad_request"}',
			});
		}
	});

	it('answers a failed conversion with a code only', async () => {
		const response = await post(
			{ op: 'document', format: 'docx+citations', document: 'a.docx' },
			[['a.docx', 'not a docx']],
		);
		expect(response).toEqual({ status: 422, body: '{"error":"conversion_failed"}' });
	});

	it('converts a document and leaves no work files behind', async () => {
		const response = await post({ ...markdown, metadata: { title: 'Kept' } }, [
			['doc.md', '# Hello'],
		]);
		expect(response.status).toEqual(200);
		expect(response.body).toContain('"Kept"');
		await vi.waitFor(async () => expect(await fs.readdir(workRoot)).toEqual([]));
	});
});

describe('convertDocument', () => {
	it('reads no file the document names in its metadata', async () => {
		const secret = await writeFile('secret.txt', 'CANARY-SECRET-VALUE');
		const csl = await writeFile('style.csl', 'CANARY-SECRET-VALUE');
		const document = await writeFile(
			'doc.md',
			[
				'---',
				`csl: ${csl}`,
				`citation-style: ${csl}`,
				`bibliography: ${secret}`,
				`citation-abbreviations: ${secret}`,
				'---',
				'',
				'Text [@key].',
			].join('\n'),
		);
		const outputDir = await fs.mkdtemp(path.join(dir, 'out-'));
		const { ast } = await convertDocument({
			format: 'markdown+tex_math_dollars',
			document,
			metadata: { title: 'Kept' },
			outputDir,
		});
		const json = JSON.stringify(ast);
		expect(json).not.toContain('CANARY-SECRET-VALUE');
		expect(json).toContain('Kept');
	});

	it('fails with a fixed code and message', async () => {
		const document = await writeFile('broken.docx', 'not a docx');
		const error = await convertDocument({
			format: 'docx+citations',
			document,
			outputDir: dir,
		}).catch((err) => err);
		expect(error).toBeInstanceOf(ConversionError);
		expect(error.code).toEqual('conversion_failed');
		expect(error.message).toEqual('conversion_failed');
		expect(error.userMessage).toEqual(conversionErrorMessage('conversion_failed'));
	});
});

describe('convertBibliography', () => {
	it('reads BibTeX into CSL items', async () => {
		const bib = await writeFile(
			'refs.bib',
			'@book{knuth, author = {Knuth, Donald}, title = {The Art of Computer Programming}, year = {1968}}',
		);
		const references = await convertBibliography(bib, 'biblatex');
		expect(references).toMatchObject([{ id: 'knuth', type: 'book' }]);
	});
});

describe('converter access key', () => {
	const key = 'k'.repeat(40);
	const keySha256 = createHash('sha256').update(key).digest('hex');
	let server: http.Server;
	let url: string;

	beforeAll(async () => {
		server = createConverterServer({ accessKeySha256: keySha256 });
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	afterAll(() => new Promise((resolve) => server.close(resolve)));

	const post = (authorization?: string) =>
		fetch(`${url}/convert`, {
			method: 'POST',
			body: new FormData(),
			headers: authorization ? { authorization } : undefined,
		}).then(async (response) => ({ status: response.status, body: await response.text() }));

	it('refuses calls without the key', async () => {
		const refused = { status: 401, body: '{"error":"unavailable"}' };
		expect(await post()).toEqual(refused);
		expect(await post('Bearer wrong')).toEqual(refused);
		expect(await post(key)).toEqual(refused);
	});

	it('takes calls with the key', async () => {
		expect((await post(`Bearer ${key}`)).status).toBe(400);
		expect((await fetch(`${url}/health`)).status).toBe(200);
	});

	it('refuses a hash that is not one', () => {
		expect(() => createConverterServer({ accessKeySha256: 'abc' })).toThrow();
	});
});
