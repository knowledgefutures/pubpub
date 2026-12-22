import express from 'express';
import supertest from 'supertest';

import { hostHeadersMiddleware } from '../hostHeaders';

const get = (isProduction: boolean, headers: Record<string, string>) => {
	const app = express();
	app.use(hostHeadersMiddleware({ isProduction }));
	app.get('/', (req, res) => {
		res.json({
			communityhostname: req.headers.communityhostname ?? null,
			localhost: req.headers.localhost ?? null,
		});
	});
	return supertest(app).get('/').set(headers);
};

describe('hostHeadersMiddleware', () => {
	it('keeps the custom domain that the edge sends', async () => {
		const res = await get(true, {
			Host: 'custom-domain-1.pubpub.org',
			communityhostname: 'journal.example.org',
		});
		expect(res.body.communityhostname).toBe('journal.example.org');
		expect(res.headers.vary).toContain('Communityhostname');
	});

	it.each([
		['www.pubpub.org', 'journal.example.org'],
		['journal.example.org', 'other.example.org'],
		['custom-domain-1.pubpub.org', 'other.pubpub.org'],
		['custom-domain-1.pubpub.org', 'www.duqduq.org:443'],
		['custom-domain-1.pubpub.org', 'www.pubpub.org:'],
		['custom-domain-1.pubpub.org', 'www.pubpub.org:1:2'],
		['custom-domain-1.pubpub.org', 'www.pubpub.org, journal.example.org'],
	])('drops it for %s sent with %s', async (Host, communityhostname) => {
		const res = await get(true, { Host, communityhostname });
		expect(res.body.communityhostname).toBeNull();
	});

	it('keeps it on any host in development', async () => {
		const res = await get(false, { Host: 'localhost', communityhostname: 'demo.pubpub.org' });
		expect(res.body.communityhostname).toBe('demo.pubpub.org');
	});

	it('drops an incoming localhost header', async () => {
		const res = await get(false, { localhost: 'elsewhere.example.com' });
		expect(res.body.localhost).toBeNull();
	});
});
