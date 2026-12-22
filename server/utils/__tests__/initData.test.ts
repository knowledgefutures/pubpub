import { modelize, setup, teardown } from 'stubstub';
import { setEnvironment } from 'utils/environment';

import { getInitialData } from '../initData';

const models = modelize`
	User user {}
	User superadmin {
		isSuperAdmin: true
	}
	Community community {
		domain: "duqduqdomaintest.underlay.org"
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
	setEnvironment(false, true, false);
});

teardown(afterAll, () => {
	setEnvironment(false, false, false);
});

const load = (user: any, staffVisit?: any) =>
	getInitialData({
		hostname: `${models.community.subdomain}.pubpub.org`,
		path: '/',
		params: {},
		query: {},
		headers: {},
		user,
		staffVisit,
	});

describe('a community with a custom domain', () => {
	it('sends visitors on the platform host to the custom domain', async () => {
		await expect(load(models.user)).rejects.toThrow('UseCustomDomain:');
		await expect(load(models.superadmin)).rejects.toThrow('UseCustomDomain:');
		await expect(load(undefined)).rejects.toThrow('UseCustomDomain:');
	});

	it('serves a staff visit on the platform host', async () => {
		const { communityData } = await load(models.superadmin, { until: Date.now() + 1000 });
		expect(communityData.id).toBe(models.community.id);
	});
});
