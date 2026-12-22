import { load } from 'cheerio';

import { Community } from 'server/models';
import { login, modelize, setup, teardown } from 'stubstub';

const models = modelize`
	Community community {}
`;

setup(beforeAll, models.resolve);
teardown(afterAll);

describe('/opensearch.xml', () => {
	it('describes the search of a Community', async () => {
		const { community } = models;
		const title = 'Arts & <b>Letters</b>';
		const favicon = 'https://assets.pubpub.org/a.png?b=c&d=</Image><script>e</script>';
		await Community.update({ title, favicon }, { where: { id: community.id } });
		const agent = await login();
		const { text, headers } = await agent
			.get('/opensearch.xml')
			.set('Host', `${community.subdomain}.pubpub.org`)
			.buffer(true)
			.parse((res, callback) => {
				let body = '';
				res.on('data', (chunk) => {
					body += chunk;
				});
				res.on('end', () => {
					(res as any).text = body;
					callback(null, body);
				});
			})
			.expect(200);
		const $ = load(text, { xmlMode: true });
		expect($('ShortName').text()).toEqual(title);
		expect($('Image').text()).toEqual(favicon);
		expect($('script, b').length).toEqual(0);
		expect(headers['content-type']).toContain('application/opensearchdescription+xml');
	});
});
