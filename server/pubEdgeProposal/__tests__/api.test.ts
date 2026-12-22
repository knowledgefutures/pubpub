import type { AddressInfo } from 'net';

import http from 'http';
import { vi } from 'vitest';

import * as publicFetch from 'server/utils/publicFetch';
import { createPublicFetcher } from 'server/utils/publicFetch';
import { login, modelize, setup } from 'stubstub';

const models = modelize`
	User user {}
	Community community {
		domain: "127.0.0.1"
		Member {
			permissions: "view"
			User viewer {}
		}
		Pub releasedPub {
			slug: "releasedproposal"
			Release {}
		}
		Pub draftPub {
			slug: "draftproposal"
		}
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
});

describe('GET /api/pubEdgeProposal', () => {
	it('requires login', async () => {
		const agent = await login();
		await agent
			.get(`/api/pubEdgeProposal?object=${encodeURIComponent('https://example.com/')}`)
			.expect(403);
	});

	it('reads the title of an ordinary page', async () => {
		const page = createPublicFetcher({ isAllowedAddress: () => true });
		const server = http.createServer((_req, res) =>
			res.end('<head><meta name="citation_title" content="A page"></head>'),
		);
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/page`;
		const spy = vi.spyOn(publicFetch, 'fetchPublicUrl').mockImplementation(page.fetchPublicUrl);
		const agent = await login(models.user);
		const { body } = await agent
			.get(`/api/pubEdgeProposal?object=${encodeURIComponent(url)}`)
			.expect(200);
		expect(body.externalPublication).toMatchObject({ title: 'A page', url });
		spy.mockRestore();
		server.close();
	});

	it('does not fetch internal addresses', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const agent = await login(models.user);
		const { body } = await agent
			.get(`/api/pubEdgeProposal?object=${encodeURIComponent('http://127.0.0.1:1/')}`)
			.expect(200);
		expect(body).toBeNull();
		expect(fetchSpy).not.toHaveBeenCalled();
		fetchSpy.mockRestore();
	});

	it('finds Pubs the user can view, without access hashes', async () => {
		const { user, viewer, releasedPub, draftPub } = models;
		const getProposal = async (as, pub) => {
			const url = `http://127.0.0.1:1/pub/${pub.slug}`;
			const { body } = await (await login(as))
				.get(`/api/pubEdgeProposal?object=${encodeURIComponent(url)}`)
				.expect(200);
			return body;
		};
		const { targetPub } = await getProposal(user, releasedPub);
		expect(targetPub.id).toEqual(releasedPub.id);
		expect(JSON.stringify(targetPub)).not.toContain(releasedPub.editHash);
		expect(await getProposal(user, draftPub)).toBeNull();
		expect((await getProposal(viewer, draftPub)).targetPub.id).toEqual(draftPub.id);
	});
});
