import { Router } from 'express';
import stripIndent from 'strip-indent';

import { getInitialData } from 'server/utils/initData';
import { escapeHtml } from 'utils/sanitizeHtml';

export const router = Router();

router.get('/opensearch.xml', (req, res) => {
	return getInitialData(req)
		.then((initialData) => {
			const { communityData } = initialData;
			const domain = escapeHtml(
				communityData.domain || `${communityData.subdomain || 'www'}.pubpub.org`,
			);
			const title = escapeHtml(communityData.title);
			const outputXML = stripIndent(`
			<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/" xmlns:moz="http://www.mozilla.org/2006/browser/search/">
				<ShortName>${title}</ShortName>
				<Description>Search ${title}</Description>
				<InputEncoding>UTF-8</InputEncoding>
				<Image width="16" height="16" type="image/x-icon">${escapeHtml(communityData.favicon)}</Image>
				<Url type="text/html" method="get" template="https://${domain}/search?q={searchTerms}"/>
			</OpenSearchDescription>
		`);
			res.set('Content-Type', 'application/opensearchdescription+xml');
			res.set('X-Content-Type-Options', 'nosniff');
			return res.send(outputXML);
		})
		.catch((err) => {
			console.error(err);
			return res.status(200).json('Error producing OpenSearch XML');
		});
});
