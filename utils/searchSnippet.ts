// Control characters, so they can't be confused with anything in the text
export const matchStart = '\u0002';
export const matchEnd = '\u0003';

/** Splits a snippet from the database into plain and matching parts. */
export const splitSnippet = (snippet: string): { text: string; isMatch: boolean }[] => {
	const [first, ...rest] = snippet.split(matchStart);
	return [
		{ text: first, isMatch: false },
		...rest.flatMap((part) => {
			const [match, ...after] = part.split(matchEnd);
			return [
				{ text: match, isMatch: true },
				{ text: after.join(''), isMatch: false },
			];
		}),
	].filter(({ text }) => text);
};
