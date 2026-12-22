import React from 'react';

import { load } from 'cheerio';
import { renderToStaticMarkup } from 'react-dom/server';

import {
	Footer,
	Header,
	PubEdge,
	PubNoteContent,
	PubTitle,
	SearchSnippet,
	TitleEditor,
} from 'components';
import LayoutBanner from 'components/Layout/LayoutBanner';
import LayoutHtml from 'components/Layout/LayoutHtml';
import { getFormattedDownload } from 'containers/Pub/PubHeader/headerUtils';
import UserHeader from 'containers/User/UserHeader';
import { PageContext } from 'utils/hooks';
import { matchEnd, matchStart } from 'utils/searchSnippet';

const url = 'javascript:run()';
const markup = '<i>a</i><img src=x onerror=run()>';

const pageContext = {
	communityData: {
		title: 'a',
		pages: [],
		collections: [],
		navigation: [],
		footerImage: 'https://assets.pubpub.org/a.png',
		footerLogoLink: url,
		heroPrimaryButton: { title: 'b', url },
		heroSecondaryButton: { title: 'c', url },
	},
	locationData: { path: '/', queryString: '', query: {}, params: {}, isBasePubPub: false },
	loginData: {},
	scopeData: { activePermissions: {}, memberData: [] },
	featureFlags: { htmlPubHeaderValues: true },
} as any;

const render = (element: React.ReactElement) =>
	load(
		renderToStaticMarkup(
			<PageContext.Provider value={pageContext}>{element}</PageContext.Provider>,
		),
	);

describe('HTML from the database', () => {
	it.each([
		['PubTitle', <PubTitle pubData={{ title: 'a', htmlTitle: markup } as any} />],
		['TitleEditor', <TitleEditor initialValue={markup} />],
		['PubNoteContent', <PubNoteContent structured={markup} unstructured={markup} />],
	])('is limited to formatting in %s', (_, element) => {
		const $ = render(element);
		expect($('i').first().text()).toEqual('a');
		expect($('[onerror]').length).toEqual(0);
	});

	it('is sanitized in layout blocks', () => {
		const html = '<b>a</b><svg><style><img src=x onerror=run()></style></svg>';
		const $ = render(<LayoutHtml content={{ html }} />);
		expect($('b').text()).toEqual('a');
		expect($('[onerror]').length).toEqual(0);
	});

	it('is text in search snippets', () => {
		const $ = render(<SearchSnippet snippet={`${markup}${matchStart}b${matchEnd}`} />);
		expect($('b').text()).toEqual('b');
		expect($('i, img').length).toEqual(0);
	});
});

describe('links from the database', () => {
	it.each([
		['Header', <Header />],
		['Footer', <Footer />],
		[
			'LayoutBanner',
			<LayoutBanner
				content={{ showButton: true, buttonType: 'link', buttonUrl: url, text: 'a' } as any}
				communityData={pageContext.communityData}
				locationData={pageContext.locationData}
				loginData={{} as any}
			/>,
		],
		['UserHeader', <UserHeader userData={{ fullName: 'a', website: url } as any} />],
		[
			'PubEdge',
			<PubEdge pubEdge={{ id: 'a', externalPublication: { title: 'b', url } } as any} />,
		],
	])('only lead to pages in %s', (_, element) => {
		const $ = render(element);
		expect($('a').length).toBeGreaterThan(0);
		expect($('a[href^="javascript:"]').length).toEqual(0);
	});

	it('only lead to files in downloads', () => {
		expect(getFormattedDownload([{ type: 'formatted', url }] as any)).toEqual(null);
		const download = { type: 'formatted', url: 'https://assets.pubpub.org/a.pdf' };
		expect(getFormattedDownload([download] as any)).toEqual(download);
	});
});
