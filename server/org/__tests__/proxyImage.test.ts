import { vi } from 'vitest';

import { fetchPublicUrl } from 'server/utils/publicFetch';
import { login, modelize, setup, teardown } from 'stubstub';

vi.mock('server/utils/publicFetch', async (importOriginal) => ({
	...(await importOriginal<typeof import('server/utils/publicFetch')>()),
	fetchPublicUrl: vi.fn(),
}));

const models = modelize`
	User superAdmin {
		isSuperAdmin: true
	}
`;

setup(beforeAll, models.resolve);
teardown(afterAll);

const getImage = async (contentType: string) => {
	vi.mocked(fetchPublicUrl).mockResolvedValue(
		new Response('<svg></svg>', { headers: { 'content-type': contentType } }) as any,
	);
	const agent = await login(models.superAdmin);
	return agent
		.get('/api/orgs/brand-helper/proxy-image')
		.query({ url: 'https://example.com/logo' })
		.set('Host', 'www.pubpub.org');
};

describe('/api/orgs/brand-helper/proxy-image', () => {
	it.each([
		'image/png',
		'image/svg+xml; charset=utf-8',
		'image/x-icon',
	])('serves %s as a download', async (contentType) => {
		const { status, headers } = await getImage(contentType);
		expect(status).toEqual(200);
		expect(headers['content-type'].split(';')[0]).toEqual(contentType.split(';')[0]);
		expect(headers['content-security-policy']).toContain('sandbox');
		expect(headers['content-disposition']).toEqual('attachment');
		expect(headers['x-content-type-options']).toEqual('nosniff');
	});

	it.each([
		'text/html',
		'text/html; x=svg',
		'image/unknown',
	])('does not serve %s', async (contentType) => {
		const { status } = await getImage(contentType);
		expect(status).toEqual(400);
	});
});
