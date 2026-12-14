import { escapeLikePattern } from '../escapeLikePattern';

describe('escapeLikePattern', () => {
	it('escapes wildcards and backslashes', () => {
		expect(escapeLikePattern('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
	});

	it('leaves plain text alone', () => {
		expect(escapeLikePattern('jane.doe@example.org')).toBe('jane.doe@example.org');
	});
});
