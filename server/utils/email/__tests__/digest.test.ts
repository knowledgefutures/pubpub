import { createPubActivityItem } from 'server/activityItem/queries';
import { Community } from 'server/models';
import { modelize, setup, teardown } from 'stubstub';

import { renderDigestEmail } from '../digest';

const models = modelize`
	Community community {
		Member {
			permissions: "admin"
			User admin {}
		}
		Pub pub {
			title: "A Pub"
		}
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
	await createPubActivityItem('pub-created', models.admin.id, models.pub.id);
});

teardown(afterAll);

const render = async (values: object) => {
	const community = (await Community.findOne({ where: { id: models.community.id } }))!.toJSON();
	return renderDigestEmail({ ...community, ...values } as any, {
		user: models.admin,
		scope: { communityId: models.community.id },
	});
};

describe('renderDigestEmail', () => {
	it('uses the community title and colors', async () => {
		const html = await render({ title: 'A Community', heroBackgroundColor: '#123456' });
		expect(html).toContain('A Community');
		expect(html).toContain('#123456');
		expect(html).toContain('A Pub');
	});

	it('leaves out values that are not colors', async () => {
		const value = 'red;}</style><h1>Hello</h1>';
		const html = await render({
			heroBackgroundColor: value,
			heroTextColor: value,
			accentColorDark: value,
			accentColorLight: value,
			headerLogo: `https://example.com/a.png");}</style><h1>Hello</h1>`,
			hideHeaderLogo: false,
		});
		expect(html).not.toContain('<h1>Hello</h1>');
	});

	it('shortens a long title and renders it quickly', async () => {
		const start = performance.now();
		const html = await render({ title: `a${' '.repeat(50_000)}b` });
		expect(performance.now() - start).toBeLessThan(2000);
		expect(html!.length).toBeLessThan(40_000);
	});
});
