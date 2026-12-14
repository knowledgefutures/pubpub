import { vi } from 'vitest';

import { Pub } from 'server/models';
import { login, modelize, setup, stubFirebaseAdmin, teardown } from 'stubstub';

import { isProxiableDownloadUrl } from '../pubDownloads';

const models = modelize`
	Community community {
		Pub pub {
        }
		Pub releasedPub {
			Release {}
		}
	}
`;

stubFirebaseAdmin();

setup(beforeAll, async () => {
	await models.resolve();
});

teardown(afterAll);

const getHost = (community) => `${community.subdomain}.pubpub.org`;

const setFormattedDownload = (pubId: string, url: string) =>
	Pub.update(
		{ downloads: [{ type: 'formatted', url, createdAt: new Date().toISOString() }] },
		{ where: { id: pubId } },
	);

describe('/pub/download/pdf', () => {
	it('404s for undefined community', async () => {
		const { pub } = models;

		const agent = await login();
		const host = 'something.pubpub.org';

		await agent.get(`/pub/${pub.slug}/download/pdf`).set('Host', host).expect(404);
	});

	it('404s for missing pub', async () => {
		const { community } = models;

		const agent = await login();
		const host = getHost(community);

		await agent.get(`/pub/fakeSlug/download/pdf`).set('Host', host).expect(404);
	});

	it('redirects to downloads that are not on the asset host', async () => {
		const { community, releasedPub } = models;
		const url = 'https://example.com/paper.pdf';
		await setFormattedDownload(releasedPub.id, url);
		const fetchSpy = vi.spyOn(global, 'fetch');

		const agent = await login();
		await agent
			.get(`/pub/${releasedPub.slug}/download/pdf`)
			.set('Host', getHost(community))
			.expect(302)
			.expect('Location', url);
		expect(fetchSpy).not.toHaveBeenCalled();
		fetchSpy.mockRestore();
	});

	it('proxies downloads on the asset host', async () => {
		const { community, releasedPub } = models;
		const url = 'https://assets.pubpub.org/abc123/paper.pdf';
		await setFormattedDownload(releasedPub.id, url);
		const fetchSpy = vi
			.spyOn(global, 'fetch')
			.mockResolvedValue(new Response('%PDF-1.4', { status: 200 }));

		const agent = await login();
		const res = await agent
			.get(`/pub/${releasedPub.slug}/download/pdf`)
			.set('Host', getHost(community))
			.expect(200);
		expect(fetchSpy).toHaveBeenCalledWith(url, expect.anything());
		expect(res.headers['content-disposition']).toContain('paper.pdf');
		fetchSpy.mockRestore();
	});

	it('does not fetch or redirect non-http download URLs', async () => {
		const { community, releasedPub } = models;
		await setFormattedDownload(releasedPub.id, 'file:///etc/passwd.pdf');
		const fetchSpy = vi.spyOn(global, 'fetch');

		const agent = await login();
		await agent
			.get(`/pub/${releasedPub.slug}/download/pdf`)
			.set('Host', getHost(community))
			.expect(404);
		expect(fetchSpy).not.toHaveBeenCalled();
		fetchSpy.mockRestore();
	});
});

describe('isProxiableDownloadUrl', () => {
	it('accepts only https URLs on the asset host', () => {
		expect(isProxiableDownloadUrl('https://assets.pubpub.org/abc/file.pdf')).toBe(true);
		expect(isProxiableDownloadUrl('http://assets.pubpub.org/abc/file.pdf')).toBe(false);
		expect(isProxiableDownloadUrl('https://assets.pubpub.org:8443/file.pdf')).toBe(false);
		expect(isProxiableDownloadUrl('https://user@assets.pubpub.org/file.pdf')).toBe(false);
		expect(isProxiableDownloadUrl('https://assets.pubpub.org.example.com/file.pdf')).toBe(
			false,
		);
		expect(isProxiableDownloadUrl('http://localhost:2019/config')).toBe(false);
		expect(isProxiableDownloadUrl('/etc/passwd')).toBe(false);
		expect(isProxiableDownloadUrl('not a url')).toBe(false);
	});
});
