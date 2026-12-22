import { vi } from 'vitest';

import { generateAccessHash, generateHash } from '../hashes';

describe('generateHash', () => {
	it('returns lowercase letters and digits of the requested length', () => {
		expect(generateHash(8)).toMatch(/^[a-z0-9]{8}$/);
		expect(generateHash()).toMatch(/^[a-z0-9]{32}$/);
		expect(generateAccessHash()).toMatch(/^[a-z0-9]{20}$/);
	});

	it('does not depend on Math.random', () => {
		const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
		expect(generateHash(32)).not.toEqual(generateHash(32));
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});
});
