import express from 'express';
import supertest from 'supertest';

import { env } from 'server/env';

import { getPPLic } from '../getHashedUserId';
import { refreshCacheCookie } from '../refreshCacheCookie';

const user = { id: 'f6a1c0de-0000-4000-8000-000000000001', salt: '' };
const signedIn = `pp-lic=${getPPLic(user)}`;
const signedOut = 'pp-lic=pp-lo';
const someoneElse = 'pp-lic=pp-li-someone-else';

const respondTo = async (
	cookie: string,
	{ isSignedIn = true, isToken = false, host = 'journal.pubpub.org' } = {},
) => {
	const app = express();
	app.use((req: any, _res, next) => {
		req.user = isSignedIn ? user : undefined;
		req.authTokenCommunityId = isToken ? 'community-id' : undefined;
		next();
	});
	app.use(refreshCacheCookie());
	app.get('/', (_req, res) => res.send('page'));
	const { headers } = await supertest(app).get('/').set({ Host: host, Cookie: cookie });
	return {
		cookies: (headers['set-cookie'] as unknown as string[]) ?? [],
		cacheControl: headers['cache-control'],
	};
};

it('depends on the server secret as well as the user', () => {
	const before = getPPLic(user);
	expect(getPPLic({ ...user })).toBe(before);
	expect(getPPLic({ id: 'someone-else' })).not.toBe(before);

	const secret = env.JWT_SIGNING_SECRET;
	env.JWT_SIGNING_SECRET = 'another secret';
	expect(getPPLic(user)).not.toBe(before);
	env.JWT_SIGNING_SECRET = secret;
});

it.each([
	['a signed-in user', signedIn, true],
	['a signed-out visitor', signedOut, false],
	['a visitor without the cookie', 'other=1', false],
])('leaves the cookie of %s as it is', async (_name, cookie, isSignedIn) => {
	const { cookies, cacheControl } = await respondTo(cookie, { isSignedIn });
	expect(cookies).toEqual([]);
	expect(cacheControl).toBeUndefined();
});

it.each([
	['no cookie', 'other=1'],
	['a signed-out cookie', signedOut],
	["someone else's cookie", someoneElse],
	['a signed-out cookie from the platform domain too', `${signedIn}; ${signedOut}`],
	['a signed-out cookie from the platform domain first', `${signedOut}; ${signedIn}`],
	["someone else's cookie from the platform domain too", `${signedIn}; ${someoneElse}`],
])('sets the cookie for a signed-in user with %s', async (_name, cookie) => {
	const { cookies, cacheControl } = await respondTo(cookie);
	expect(cookies).toHaveLength(2);
	expect(cookies[0]).toMatch(/^pp-lic=; Domain=\.pubpub\.org; Path=\/; Expires=Thu, 01 Jan 1970/);
	expect(cookies[1]).toContain(`${signedIn};`);
	expect(cookies[1]).not.toContain('Domain');
	expect(cacheControl).toBe('private, no-store');
});

it.each([
	['a signed-in cookie', signedIn],
	['a signed-in cookie from the platform domain too', `${signedOut}; ${signedIn}`],
	['a signed-in cookie from the platform domain first', `${signedIn}; ${signedOut}`],
])('removes the cookie of a signed-out visitor with %s', async (_name, cookie) => {
	const { cookies, cacheControl } = await respondTo(cookie, { isSignedIn: false });
	expect(cookies[0]).toMatch(/^pp-lic=; Domain=\.pubpub\.org;/);
	expect(cookies[1]).toMatch(/^pp-lic=; Path=\/; Expires=Thu, 01 Jan 1970/);
	expect(cacheControl).toBe('private, no-store');
});

it('has nothing to remove from a custom domain', async () => {
	const { cookies } = await respondTo(signedOut, { host: 'journal.example.org' });
	expect(cookies).toHaveLength(1);
	expect(cookies[0]).toContain(`${signedIn};`);
});

it('is not for API tokens', async () => {
	expect((await respondTo('other=1', { isToken: true })).cookies).toEqual([]);
});
