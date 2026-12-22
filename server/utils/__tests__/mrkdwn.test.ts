import { mrkdwn } from '../mrkdwn';
import { buildNewCommunityBlocks } from '../slack';

describe('mrkdwn', () => {
	it('escapes the values and keeps the template', () => {
		expect(mrkdwn`*<${'https://example.com'}|${'a <b> & c'}>*`).toEqual(
			'*<https://example.com|a &lt;b&gt; &amp; c>*',
		);
	});

	it('is used for the details of a new community', () => {
		const link = '<https://example.com|Example>';
		const blocks = buildNewCommunityBlocks({
			title: link,
			description: link,
			adminName: link,
			adminEmail: 'a@example.com',
			subdomain: 'a',
			spamScore: 0,
			url: 'https://a.pubpub.org',
			spamDashUrl: 'https://pubpub.org/superadmin/spam',
		});
		expect(JSON.stringify(blocks)).not.toContain('<https://example.com');
	});
});
