import { matchEnd, matchStart, splitSnippet } from 'utils/searchSnippet';

describe('splitSnippet', () => {
	it('separates matches from the text around them', () => {
		expect(
			splitSnippet(`<i>a</i> ${matchStart}b${matchEnd} c ${matchStart}d${matchEnd}`),
		).toEqual([
			{ text: '<i>a</i> ', isMatch: false },
			{ text: 'b', isMatch: true },
			{ text: ' c ', isMatch: false },
			{ text: 'd', isMatch: true },
		]);
	});

	it('returns text without matches as it is', () => {
		expect(splitSnippet('a')).toEqual([{ text: 'a', isMatch: false }]);
	});
});
