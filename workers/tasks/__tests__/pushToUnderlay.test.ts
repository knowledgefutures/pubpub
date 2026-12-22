import { vi } from 'vitest';

import { env } from 'server/env';
import { Community, Export } from 'server/models';
import { UnderlayClient } from 'server/underlay/client';
import { upsertUnderlayIntegration } from 'server/underlayIntegration/queries';
import { assetsClient } from 'server/utils/s3';
import { modelize, setup, teardown } from 'stubstub';

import { pushToUnderlayTask } from '../pushToUnderlay';

const { fetchPublicUrl } = vi.hoisted(() => ({ fetchPublicUrl: vi.fn() }));

vi.mock('server/utils/publicFetch', async (importOriginal) => ({
	...(await importOriginal<typeof import('server/utils/publicFetch')>()),
	fetchPublicUrl,
}));

const models = modelize`
	Community community {
		Pub pub {
			Release release {
				createdAt: "2020-01-01"
				historyKey: 1
			}
		}
	}
`;

const avatar = 'https://assets.pubpub.org/exports/other-file.zip';
const favicon = 'http://images.example.org/favicon.png';
const exportUrl = 'https://assets.pubpub.org/old/file.pdf';
const signedUrl = `${exportUrl}?signature=1`;

const uploaded: string[] = [];

setup(beforeAll, async () => {
	env.AES_ENCRYPTION_KEY = 'ab'.repeat(32);
	await models.resolve();
	const { community, pub } = models;
	await Community.update({ avatar, favicon }, { where: { id: community.id } });
	await Export.create({ pubId: pub.id, historyKey: 1, format: 'pdf', url: exportUrl });
	await upsertUnderlayIntegration(community.id, {
		underlayOrg: 'org',
		underlayCollection: 'collection',
		apiKey: 'key',
		includeReleaseHtml: false,
		includeAssets: true,
		exportFormats: ['pdf'],
	});
	vi.spyOn(UnderlayClient.prototype, 'verifyConnection').mockResolvedValue({
		ok: true,
		message: '',
		steps: [],
	});
	vi.spyOn(UnderlayClient.prototype, 'ensureCollection').mockResolvedValue();
	vi.spyOn(UnderlayClient.prototype, 'putFile').mockImplementation(async (file) => {
		uploaded.push(String(file.bytes));
	});
	vi.spyOn(UnderlayClient.prototype, 'push').mockResolvedValue({
		status: 'noop',
		reason: 'test',
	});
});

teardown(afterAll, () => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it('downloads files with the public fetcher and signs only files from the exports table', async () => {
	const plainFetch = vi.fn(async () => new Response('plain'));
	vi.stubGlobal('fetch', plainFetch);
	const sign = vi.spyOn(assetsClient, 'getPresignedUrl').mockResolvedValue(signedUrl);
	const bodies = { [favicon]: 'favicon', [signedUrl]: 'pdf' };
	fetchPublicUrl.mockImplementation(async (url: string) =>
		url in bodies ? new Response(bodies[url]) : new Response('', { status: 403 }),
	);

	await pushToUnderlayTask({ communityId: models.community.id });

	expect(plainFetch).not.toHaveBeenCalled();
	expect(fetchPublicUrl.mock.calls.map(([url]) => url)).toEqual(
		expect.arrayContaining([avatar, favicon, exportUrl, signedUrl]),
	);
	expect(sign.mock.calls.map(([key]) => key)).toEqual(['old/file.pdf']);
	expect(uploaded).toEqual(expect.arrayContaining(['pdf']));
});
