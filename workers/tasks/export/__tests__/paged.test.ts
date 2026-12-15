import { vi } from 'vitest';

import { exportWithPaged } from '../paged';

const { uploadFile } = vi.hoisted(() => ({
	uploadFile: vi.fn(async (key: string, _body: Buffer, _options?: object) => ({
		url: `https://assets.pubpub.org/${key}`,
	})),
}));

vi.mock('server/utils/s3', () => ({ assetsClient: { uploadFile } }));

const pdf = Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'latin1');

const respondWith = (body: BodyInit, status = 200) => {
	const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(body, { status }));
	vi.stubGlobal('fetch', fetch);
	return fetch;
};

describe('exportWithPaged', () => {
	beforeEach(() => {
		uploadFile.mockClear();
		vi.stubEnv('ACCESS_KEY', '');
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});

	it('uploads the PDF pubstash returns under an export key', async () => {
		const fetch = respondWith(pdf);
		const url = await exportWithPaged('<p>hi</p>', { communityId: 'c1', pubId: 'p1' });
		expect(fetch.mock.calls[0][0]).toBe('http://pubstash:8080/convert?format=pdf');
		expect(url).toMatch(
			/^https:\/\/assets\.pubpub\.org\/cc1\/pp1\/exports\/[0-9a-f]{16}\.pdf$/,
		);
		const [key, body, options] = uploadFile.mock.calls[0];
		expect(url).toBe(`https://assets.pubpub.org/${key}`);
		expect(Buffer.compare(body, pdf)).toBe(0);
		expect(options).toMatchObject({ contentType: 'application/pdf' });
	});

	it('sends the access key when there is one', async () => {
		vi.stubEnv('ACCESS_KEY', 'the-key');
		const fetch = respondWith(pdf);
		await exportWithPaged('<p>hi</p>', { communityId: 'c1', pubId: 'p1' });
		expect(fetch.mock.calls[0][1].headers).toMatchObject({ Authorization: 'the-key' });
	});

	it('sends no access key when there is none', async () => {
		const fetch = respondWith(pdf);
		await exportWithPaged('<p>hi</p>', { communityId: 'c1', pubId: 'p1' });
		expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('Authorization');
	});

	it('uploads nothing that is not a PDF', async () => {
		respondWith('<html><body>not a pdf</body></html>');
		await expect(
			exportWithPaged('<p>hi</p>', { communityId: 'c1', pubId: 'p1' }),
		).rejects.toThrow('wrong_file_type');
		expect(uploadFile).not.toHaveBeenCalled();
	});

	it('uploads nothing when pubstash fails', async () => {
		respondWith('{"error":"boom"}', 500);
		await expect(
			exportWithPaged('<p>hi</p>', { communityId: 'c1', pubId: 'p1' }),
		).rejects.toThrow(/PDF export failed/);
		expect(uploadFile).not.toHaveBeenCalled();
	});
});
