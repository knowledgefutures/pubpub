import { vi } from 'vitest';

import { login, modelize, setup, teardown } from 'stubstub';

vi.mock('server/utils/s3', async (importOriginal) => ({
	...(await importOriginal<typeof import('server/utils/s3')>()),
	createPubPubS3Client: () => ({
		uploadFileSplit: async (
			_key: string,
			file: AsyncIterable<Buffer>,
			{ progressCallback },
		) => {
			let loaded = 0;
			for await (const chunk of file) {
				loaded += chunk.length;
			}
			await new Promise((resolve) => {
				setTimeout(resolve, 100);
			});
			progressCallback({ loaded });
		},
	}),
}));

const models = modelize`
	Community community {
		Member {
			permissions: "admin"
			User admin {}
		}
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
});

teardown(afterAll);

const upload = async (body?: string) => {
	const agent = await login(models.admin);
	const request = agent
		.post('/api/upload')
		.set('Host', `${models.community.subdomain}.pubpub.org`);
	return body === undefined
		? request
		: request.set('Content-Type', 'multipart/form-data; boundary=x').send(body);
};

const filePart = [
	'--x',
	'Content-Disposition: form-data; name="file"; filename="a.txt"',
	'Content-Type: text/plain',
	'',
	'hello',
].join('\r\n');

describe('POST /api/upload', () => {
	it('stores a file', async () => {
		const { status, body } = await upload(`${filePart}\r\n--x--\r\n`);
		expect(status).toBe(201);
		expect(body.size).toBe(5);
	});

	it.each([
		['a body that is not multipart', 'garbage'],
		['a file that is cut short', filePart],
		[
			'a file of a refused type that is cut short',
			filePart.replace('text/plain', 'application/x-msdownload'),
		],
		[
			'a body without a file',
			'--x\r\nContent-Disposition: form-data; name="a"\r\n\r\nb\r\n--x--\r\n',
		],
	])('refuses %s', async (_, body) => {
		expect((await upload(body)).status).toBe(400);
	});
});
