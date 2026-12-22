import { Collection, CollectionPub, Community, Page, Pub } from 'server/models';
import { modelize, setup } from 'stubstub';

import { accessHashes, withAccessHashes } from '../accessHashes';

const models = modelize`
	Community community {
		Page page {
			title: "Page"
			slug: "about-us"
		}
		Collection collection {
			CollectionPub collectionPub {
				Pub pub {}
			}
		}
	}
`;

setup(beforeAll, async () => {
	await models.resolve();
	const { community, page, collection, pub } = models;
	for (const { constructor: model, id } of [community, page, collection, pub]) {
		const names = accessHashes.filter((name) => name in model.getAttributes());
		// biome-ignore lint/performance/noAwaitInLoops: a few updates
		await model.update(
			Object.fromEntries(names.map((name) => [name, `${model.name}-${name}`])),
			{ where: { id } },
		);
	}
});

const expectNoHashes = (value: unknown) => expect(JSON.stringify(value)).not.toMatch(/Hash/);

describe('access hashes', () => {
	const elements: [string, any][] = [
		['community', Community],
		['page', Page],
		['collection', Collection],
		['pub', Pub],
	];

	it.each(elements)('are only loaded by name for a %s', async (name, model) => {
		const where = { id: models[name].id };
		const names = accessHashes.filter((hash) => hash in model.getAttributes());
		expect(names).toContain('viewHash');
		expectNoHashes(await model.findOne({ where }));
		expectNoHashes(await model.findAll({ where, raw: true }));
		expectNoHashes(await model.findOne({ where, attributes: { exclude: ['createdAt'] } }));

		const one = await model.findOne({ where, attributes: ['id', 'viewHash'] });
		expect(one.toJSON()).toEqual({ id: where.id, viewHash: `${model.name}-viewHash` });

		const all = await model.findOne({ where, attributes: withAccessHashes(model) });
		expect(all.toJSON()).toMatchObject({
			id: where.id,
			...Object.fromEntries(names.map((hash) => [hash, `${model.name}-${hash}`])),
		});
		expect(all.createdAt).toBeTruthy();
	});

	it('are left out of included models', async () => {
		const { collectionPub } = models;
		const find = (attributes?: any) =>
			CollectionPub.findOne({
				where: { id: collectionPub.id },
				include: [
					{
						model: Pub,
						as: 'pub',
						attributes,
						include: [{ model: Community, as: 'community', attributes }],
					},
					{ model: Collection, as: 'collection', attributes },
				],
			});
		for (const attributes of [undefined, { exclude: ['avatar'] }, { include: ['title'] }]) {
			// biome-ignore lint/performance/noAwaitInLoops: a few queries
			const found = await find(attributes);
			expect(found?.pub?.community?.id).toEqual(models.community.id);
			expect(found?.collection?.title).toBeTruthy();
			expectNoHashes(found);
		}
		const named = (await find({ include: ['viewHash'] }))!.toJSON() as any;
		expect(named.pub.viewHash).toEqual('Pub-viewHash');
		expect(named.pub.editHash).toBeUndefined();
	});

	it('stay in the database when a model without them is saved', async () => {
		const pub = (await Pub.findByPk(models.pub.id))!;
		await pub.update({ title: 'New title' });
		expectNoHashes(pub);
		const { viewHash } = (await Pub.findByPk(pub.id, { attributes: ['viewHash'] }))!;
		expect(viewHash).toEqual('Pub-viewHash');
	});
});
