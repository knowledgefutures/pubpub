import React from 'react';

import { splitSnippet } from 'utils/searchSnippet';

type Props = {
	snippet: string;
	matchTag?: 'b' | 'mark';
};

const SearchSnippet = ({ snippet, matchTag: MatchTag = 'b' }: Props) => (
	<>
		{splitSnippet(snippet).map(({ text, isMatch }, index) =>
			// biome-ignore lint/suspicious/noArrayIndexKey: the parts never change order
			isMatch ? <MatchTag key={index}>{text}</MatchTag> : text,
		)}
	</>
);

export default SearchSnippet;
