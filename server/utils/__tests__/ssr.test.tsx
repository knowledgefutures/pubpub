import React from 'react';

import Enzyme, { shallow } from 'enzyme';
import Adapter from 'enzyme-adapter-react-16';
import { PassThrough } from 'stream';
import { vi } from 'vitest';

import { attributionsData, pubData } from 'utils/storybook/data';
import dataInitial from 'utils/storybook/data/dataInitial';

import { generateMetaComponents, renderToNodeStream } from '../ssr';

Enzyme.configure({ adapter: new Adapter() });
const defaultProps = {
	initialData: dataInitial,
	attributions: pubData.attributions,
	title: 'Test Pub',
};

const MetaComponents = (props) => <React.Fragment>{generateMetaComponents(props)}</React.Fragment>;

beforeEach(() => {
	vi.resetModules();
});

describe('renderToNodeStream', () => {
	const createResponse = () => Object.assign(new PassThrough(), { setHeader: vi.fn() });

	it('writes the page', async () => {
		const res = createResponse();
		renderToNodeStream(res, <p>Hello</p>);
		const chunks: Buffer[] = [];
		for await (const chunk of res) {
			chunks.push(chunk);
		}
		expect(Buffer.concat(chunks).toString()).toContain('Hello</p>');
	});

	it('closes the response when a component throws', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const Broken = () => {
			throw new Error('Broken');
		};
		const res = createResponse();
		res.resume();
		const closed = new Promise((resolve) => res.on('close', resolve));
		renderToNodeStream(res, <Broken />);
		await closed;
		expect(res.destroyed).toBe(true);
	});
});

describe('generateMetaComponents', () => {
	it('generates citation_author metadata for every author WITHOUT a contributor role as their primary role', () => {
		const attributions = pubData.attributions.map((att) => ({ ...att }));
		attributions[0].roles = ['Editor'];
		attributions[1].roles = ['Test role', 'Editor'];

		const wrap = shallow(<MetaComponents {...defaultProps} attributions={attributions} />);
		expect(
			wrap.containsMatchingElement(<meta name="citation_author" content="Weiwei Hsu" />),
		).toBeFalsy();
		expect(
			wrap.containsMatchingElement(<meta name="citation_author" content="Hugh Dubberly" />),
		).toBeTruthy();
		expect(
			wrap.containsMatchingElement(<meta name="citation_author" content="Ian Reynolds" />),
		).toBeTruthy();
	});

	it('generates citation_editor metadata for every contributor WITH a contributor role as their primary role', () => {
		const attributions = pubData.attributions.map((att) => ({ ...att }));
		attributions[1].roles = ['Series Editor', 'Test role'];
		attributions[2].roles = ['Test role', 'Writing – Review & Editing'];

		const wrap = shallow(<MetaComponents {...defaultProps} attributions={attributions} />);
		expect(
			wrap.containsMatchingElement(<meta name="citation_editor" content="Weiwei Hsu" />),
		).toBeFalsy();
		expect(
			wrap.containsMatchingElement(<meta name="citation_editor" content="Hugh Dubberly" />),
		).toBeTruthy();
		expect(
			wrap.containsMatchingElement(<meta name="citation_editor" content="Ian Reynolds" />),
		).toBeFalsy();
	});

	it('generates the expected meta elements', async () => {
		const props = {
			...defaultProps,
			attributions: [...attributionsData, ...pubData.attributions],
		};

		vi.doMock('utils/environment', async () => {
			const originalModule = await vi.importActual('utils/environment');
			return {
				__esModule: true,
				...originalModule,
				isProd: vi.fn(() => true),
			};
		});

		const ssrModule = await import('../ssr');

		expect(ssrModule.generateMetaComponents(props as any)).toMatchInlineSnapshot(`
		[
		  <link
		    href="https://localhost/rss.xml"
		    rel="alternate"
		    title="Test Pub RSS Feed"
		    type="application/rss+xml"
		  />,
		  <title>
		    Test Pub
		  </title>,
		  <meta
		    content="Test Pub"
		    property="og:title"
		  />,
		  <meta
		    content="Test Pub"
		    name="twitter:title"
		  />,
		  <meta
		    content="Test Pub"
		    name="twitter:image:alt"
		  />,
		  <meta
		    content="Test Pub"
		    name="citation_title"
		  />,
		  <meta
		    content="Test Pub"
		    name="dc.title"
		  />,
		  <meta
		    content="Joi Ito's PubPub"
		    property="og:site_name"
		  />,
		  <meta
		    content="Joi Ito's PubPub"
		    name="citation_journal_title"
		  />,
		  <meta
		    content="https://localhost/login"
		    property="og:url"
		  />,
		  <meta
		    content="website"
		    property="og:type"
		  />,
		  <link
		    href="https://assets.pubpub.org/12e422ul/41507920476077.png"
		    rel="icon"
		    sizes="256x256"
		    type="image/png"
		  />,
		  [
		    <meta
		      content="Ian Reynolds"
		      name="citation_author"
		    />,
		    <meta
		      content="Travis Rich"
		      name="citation_author"
		    />,
		    <meta
		      content="Catherine Ahearn"
		      name="citation_author"
		    />,
		    <meta
		      content="Gabriel Stein"
		      name="citation_author"
		    />,
		    <meta
		      content="Joel Gustafson"
		      name="citation_author"
		    />,
		    <meta
		      content="Weiwei Hsu"
		      name="citation_author"
		    />,
		    <meta
		      content="Hugh Dubberly"
		      name="citation_author"
		    />,
		    <meta
		      content="Ian Reynolds"
		      name="citation_author"
		    />,
		  ],
		  [
		    <meta
		      content="Ian Reynolds"
		      name="dc.creator"
		    />,
		    <meta
		      content="Travis Rich"
		      name="dc.creator"
		    />,
		    <meta
		      content="Catherine Ahearn"
		      name="dc.creator"
		    />,
		    <meta
		      content="Gabriel Stein"
		      name="dc.creator"
		    />,
		    <meta
		      content="Joel Gustafson"
		      name="dc.creator"
		    />,
		    <meta
		      content="Weiwei Hsu"
		      name="dc.creator"
		    />,
		    <meta
		      content="Hugh Dubberly"
		      name="dc.creator"
		    />,
		    <meta
		      content="Ian Reynolds"
		      name="dc.creator"
		    />,
		  ],
		  [],
		  <meta
		    content="924988584221879"
		    property="fb:app_id"
		  />,
		  <meta
		    content="summary"
		    name="twitter:card"
		  />,
		  <meta
		    content="@pubpub"
		    name="twitter:site"
		  />,
		]
	`);
	});
	it('includes nofollow robot meta tags if the environment is not prod', async () => {
		const props = {
			...defaultProps,
			attributions: [...attributionsData, ...pubData.attributions],
		};

		vi.doMock('utils/environment', async () => {
			const originalModule = await vi.importActual('utils/environment');
			return {
				__esModule: true,
				...originalModule,
				isProd: vi.fn(() => false),
			};
		});

		const ssrModule = await import('../ssr');
		expect(ssrModule.generateMetaComponents(props as any)).toContainEqual(
			<meta key="un1" name="robots" content="noindex,nofollow" />,
		);
	});
});
