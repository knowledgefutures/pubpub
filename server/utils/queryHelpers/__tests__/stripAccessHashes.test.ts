import { stripAccessHashes } from '../stripAccessHashes';

describe('stripAccessHashes', () => {
	it('nulls access hashes at every depth', () => {
		const createdAt = new Date('2024-01-01');
		const input = {
			id: 'edge',
			createdAt,
			targetPub: {
				id: 'pub',
				viewHash: 'v',
				editHash: 'e',
				reviewHash: 'r',
				commentHash: 'c',
				collectionPubs: [{ collection: { id: 'col', viewHash: 'cv', editHash: 'ce' } }],
			},
		};
		expect(stripAccessHashes(input)).toEqual({
			id: 'edge',
			createdAt,
			targetPub: {
				id: 'pub',
				viewHash: null,
				editHash: null,
				reviewHash: null,
				commentHash: null,
				collectionPubs: [{ collection: { id: 'col', viewHash: null, editHash: null } }],
			},
		});
		expect(input.targetPub.editHash).toBe('e');
	});

	it('serializes model instances via toJSON', () => {
		const instance = { toJSON: () => ({ id: 'pub', editHash: 'e', title: 'T' }) };
		expect(stripAccessHashes([instance])).toEqual([{ id: 'pub', editHash: null, title: 'T' }]);
	});

	it('passes through primitives and nullish values', () => {
		expect(stripAccessHashes(null)).toBeNull();
		expect(stripAccessHashes(undefined)).toBeUndefined();
		expect(stripAccessHashes('editHash')).toBe('editHash');
	});
});
