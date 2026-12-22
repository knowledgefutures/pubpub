/**
 * KF Auth integration routes for PubPub.
 *
 * OIDC login/callback:
 *   GET  /auth/login       — redirect to KF Auth
 *   GET  /auth/callback    — handle OIDC callback, create session
 *   GET  /auth/session-set — establish session on a community's host (via encrypted token)
 *   POST /auth/staff-visit — start a staff visit to a community (superadmins, on the app's own host)
 *   POST /auth/staff-visit/end — end the visit on this host
 *   POST /auth/logout      — clear session + redirect to KF Auth logout
 *
 * Calls from the KF console, each checked by its KF-Console-Token (./consoleToken):
 *   POST /api/kf/webhooks             — receive webhook events from KF Auth (profile, bans, sessions)
 *   GET  /api/kf/branding             — return community branding for login page
 *   GET  /api/kf/contexts             — list communities (local dev)
 *   GET  /api/kf/summary              — a KF Account's orgs and communities (console org-assets)
 *   GET  /api/kf/usage                — a KF Account's billable usage (nothing calls it yet)
 */

import { Router } from 'express';
import { promisify } from 'util';

import { Community, User } from 'server/models';
import { getKfAccountSummary, getKfAccountUsage } from 'server/org/kfQueries';
import { isConfirmedSpamUser } from 'server/spamTag/userQueries';
import { DisposableEmailError } from 'server/utils/disposableEmail';
import { logout } from 'server/utils/logout';
import { getPublicHost } from 'server/utils/publicHost';
import { safeReturnTo } from 'server/utils/returnTo';
import { setCacheCookie } from 'utils/caching/cacheCookie';
import { isDevelopment, isDuqDuq } from 'utils/environment';

import { requireKfConsoleToken } from './consoleToken';
import { isMarkedBrowser, markBrowser, openLoginState, sealLoginState } from './loginState';
import {
	APP_URL,
	buildAuthorizeUrl,
	decodeIdTokenClaims,
	exchangeCode,
	fetchUserInfo,
	generateCodeVerifier,
	OIDC_ISSUER_URL,
} from './oidc.server';
import { provisionLocalUser } from './provisionLocalUser';
import { getKfSessionTokens, setKfSessionTokens } from './sessionCheck';
import {
	createSessionSetToken,
	isAppHost,
	isCommunityHost,
	isKnownHost,
	isPlatformSubdomain,
	redeemSessionSetToken,
	type SessionSetData,
} from './sessionTransfer';
import { findCommunityToVisit, requestStaffVisit, takeRequestedStaffVisit } from './staffVisit';
import {
	handleSessionRevoked,
	handleUserBanned,
	handleUserSessionsRevoked,
	handleUserUnbanned,
	handleUserUpdated,
} from './webhookHandlers';

// ── Helpers ──────────────────────────────────────────────────────────

const ACCOUNT_RESTRICTED_MESSAGE =
	'Your account has been restricted. If you believe this is an error, please contact hello@pubpub.org.';
const NO_COOKIES_MESSAGE = 'Could not finish signing in. Please allow cookies and try again.';

const getProtocol = () => (isDevelopment() ? 'http' : 'https');

/** Whether the browser opens this as a page, rather than a script or a frame on one. */
const isPageVisit = (req: any) =>
	[undefined, 'document'].includes(req.headers['sec-fetch-dest'] as string | undefined);

/** Browsers follow a redirect before the response ends, which is when the session is saved. */
const saveSession = (req: any) => promisify(req.session.save.bind(req.session))();

const createSessionSetUrl = (host: string, data: SessionSetData) => {
	const token = createSessionSetToken(host, data);
	return `${getProtocol()}://${host}/auth/session-set?token=${encodeURIComponent(token)}`;
};

// ── Router ───────────────────────────────────────────────────────────

export const router = Router();

router.use('/auth', (_req, res, next) => {
	res.setHeader('Cache-Control', 'private, no-store');
	next();
});

// ─── OIDC login ──────────────────────────────────────────────────────

router.get('/auth/login', async (req: any, res: any) => {
	const returnTo = safeReturnTo(req.query.return_to);

	// The callback is on the app's own host, so the login's cookie has to be set there.
	if (!isAppHost(req)) {
		if (req.query.host !== undefined) {
			return res.status(400).send('Please log in from the page you want to open.');
		}
		const params = new URLSearchParams({
			return_to: returnTo,
			host: getPublicHost(req),
			mark: markBrowser(req, res),
			...(req.query.again && { again: '1' }),
		});
		return res.redirect(`${APP_URL}/auth/login?${params}`);
	}

	const requestHost = String(req.query.host ?? getPublicHost(req)).toLowerCase();
	const knownHost = (await isKnownHost(requestHost)) ? requestHost : undefined;
	const communityHost =
		req.query.host !== undefined && knownHost && isCommunityHost(knownHost)
			? knownHost
			: undefined;
	const mark = typeof req.query.mark === 'string' ? req.query.mark.slice(0, 43) : undefined;

	const staffVisit =
		mark && isPageVisit(req) ? takeRequestedStaffVisit(req, communityHost) : undefined;
	if (staffVisit) {
		const { refreshToken, kfSessionId } = getKfSessionTokens(req);
		return res.redirect(
			createSessionSetUrl(staffVisit.host, {
				u: req.user.id,
				r: returnTo,
				s: kfSessionId,
				rt: refreshToken,
				m: mark,
				v: staffVisit,
			}),
		);
	}

	if (req.user && isPageVisit(req) && !(await isConfirmedSpamUser(req.user.id))) {
		if (!communityHost) {
			return res.redirect(returnTo);
		}
		// Other domains always go through KF Auth.
		const { refreshToken, kfSessionId } = getKfSessionTokens(req);
		if (mark && refreshToken && kfSessionId && isPlatformSubdomain(communityHost)) {
			return res.redirect(
				createSessionSetUrl(communityHost, {
					u: req.user.id,
					r: returnTo,
					s: kfSessionId,
					rt: refreshToken,
					m: mark,
					...(req.query.again && { again: true }),
				}),
			);
		}
	}

	const codeVerifier = generateCodeVerifier();
	const stateToken = sealLoginState(req, res, {
		v: codeVerifier,
		h: communityHost,
		r: returnTo,
		...(req.query.again && { again: true }),
		...(mark && { m: mark }),
	});

	const { url } = await buildAuthorizeUrl(stateToken, codeVerifier, knownHost);

	return res.redirect(url);
});

// ─── OIDC callback ───────────────────────────────────────────────────

router.get('/auth/callback', async (req: any, res: any) => {
	try {
		const { code, state, error } = req.query;

		if (error) {
			console.error('KF Auth error:', error, req.query.error_description);
			return res.status(400).send('Authentication failed. Please try again.');
		}

		if (!code || !state) {
			return res.status(400).send('Missing authentication parameters.');
		}

		const opened = openLoginState(req, state);
		if (!opened) {
			return res.status(400).send('Invalid or expired authentication state.');
		}

		const { v: codeVerifier, h: stateHost, r: rawReturn, again, m } = opened.state;
		const communityHost =
			stateHost && isCommunityHost(stateHost) && (await isKnownHost(stateHost))
				? stateHost
				: undefined;
		const returnTo = safeReturnTo(rawReturn);
		const protocol = getProtocol();

		if (!opened.isCurrent) {
			if (!opened.canRetry) {
				return res.status(400).send(NO_COOKIES_MESSAGE);
			}
			markBrowser(req, res);
			const params = new URLSearchParams({ return_to: returnTo, again: '1' });
			// Logins for a community's host start there.
			if (communityHost) {
				return res.redirect(`${protocol}://${communityHost}/auth/login?${params}`);
			}
			return res.redirect(`/auth/login?${params}`);
		}

		// Exchange authorization code for tokens
		const tokens = await exchangeCode(code, codeVerifier);

		// Fetch user info from KF Auth
		const userInfo = await fetchUserInfo(tokens.access_token);
		const kfUserId = userInfo.sub;

		const user = await provisionLocalUser(kfUserId, userInfo);

		if (await isConfirmedSpamUser(user.id)) {
			return res.status(403).send(ACCOUNT_RESTRICTED_MESSAGE);
		}

		// kf-auth session id from the ID token's sid claim — stored on the
		// local session so the session.revoked webhook can target it.
		const kfSessionId = tokens.id_token
			? (decodeIdTokenClaims(tokens.id_token).sid ?? null)
			: null;

		// A session counts only on its own host, so for a community's host we can't make it here.
		// Create a one-time encrypted token and redirect to session-set there.
		if (communityHost) {
			const sessionSetUrl = createSessionSetUrl(communityHost, {
				u: user.id,
				r: returnTo,
				s: kfSessionId,
				// Hand the refresh token to that origin so it can store it on the
				// session it creates (server-side revalidation needs it there).
				rt: tokens.refresh_token,
				m,
				again,
			});
			return res.redirect(sessionSetUrl);
		}

		// For the app's own host: create session directly
		const logIn = promisify(req.logIn.bind(req));
		await logIn(user);

		// Store the refresh token + kf session id and schedule revalidation.
		setKfSessionTokens(req, {
			refreshToken: tokens.refresh_token,
			kfSessionId,
		});

		setCacheCookie(req, res, user);
		await saveSession(req);
		return res.redirect(returnTo);
	} catch (err: any) {
		if (err instanceof DisposableEmailError) {
			return res.status(400).send(err.message);
		}
		console.error('OIDC callback error:', err);
		const detail = isDuqDuq() ? ` (${err?.message || err})` : '';
		return res.status(500).send(`Login failed. Please try again.${detail}`);
	}
});

// ─── Session transfer to another host ────────────────────────────────

router.get('/auth/session-set', async (req: any, res: any) => {
	try {
		const { token } = req.query;
		if (!token) {
			return res.status(400).send('Missing session token.');
		}

		const host = getPublicHost(req);
		const redeemed = await redeemSessionSetToken(token, host);
		if (!redeemed.ok) {
			return res
				.status(400)
				.send(
					redeemed.reason === 'invalid'
						? 'Invalid session token.'
						: 'Session token expired. Please log in again.',
				);
		}
		const { data } = redeemed;

		if (!isMarkedBrowser(req, data.m)) {
			if (data.again) return res.status(400).send(NO_COOKIES_MESSAGE);
			const params = new URLSearchParams({ return_to: safeReturnTo(data.r), again: '1' });
			return res.redirect(`/auth/login?${params}`);
		}

		const user = await User.findOne({ where: { id: data.u } });
		if (!user) {
			return res.status(400).send('User not found.');
		}

		// Create Passport session on this domain
		// A visit never joins a session that is already there.
		if (data.v) req.user = undefined;
		const logIn = promisify(req.logIn.bind(req));
		await logIn(user);

		// Store the refresh token + kf session id and schedule revalidation
		// (this origin is where server-side revalidation will run).
		if (data.v) req.session.staffVisit = data.v;
		setKfSessionTokens(req, { refreshToken: data.rt, kfSessionId: data.s });

		// Set the CDN cache cookie on this domain
		setCacheCookie(req, res, user);

		await saveSession(req);
		return res.redirect(safeReturnTo(data.r));
	} catch (err) {
		console.error('Session-set error:', err);
		return res.status(500).send('Failed to establish session. Please try again.');
	}
});

// ─── Staff visits ────────────────────────────────────────────────────

router.post('/auth/staff-visit', async (req, res) => {
	try {
		// Off the app's own host, nobody is a superadmin.
		if (!req.user?.isSuperAdmin) {
			return res.status(404).json({ error: 'Not found' });
		}
		const community = await findCommunityToVisit(String(req.body.community ?? ''));
		if (!community) {
			return res.status(404).json({ error: 'Community not found' });
		}
		const url = await requestStaffVisit(req, community);
		console.log(
			JSON.stringify({
				event: 'staff-visit',
				userId: req.user.id,
				communityId: community.id,
			}),
		);
		return res.json({ url });
	} catch (err) {
		console.error('Staff visit error:', err);
		return res.status(500).json({ error: 'Failed to start the visit. Please try again.' });
	}
});

router.post('/auth/staff-visit/end', (req, res) => {
	delete req.session.staffVisit;
	return res.json({});
});

// ─── Logout ──────────────────────────────────────────────────────────

router.post('/auth/logout', async (req, res: any) => {
	try {
		await logout(req, res);
	} catch (err) {
		console.error('Logout error:', err);
	}
	const returnUrl = `${process.env.APP_URL || 'http://localhost:9876'}/`;
	return res.redirect(
		`${OIDC_ISSUER_URL}/auth/signout?redirect_uri=${encodeURIComponent(returnUrl)}`,
	);
});

// ─── Calls from the KF console ──────────────────────────────────────

// Every method on these paths needs a KF-Console-Token for that path's registered URL.
for (const path of [
	'/api/kf/webhooks',
	'/api/kf/summary',
	'/api/kf/usage',
	'/api/kf/contexts',
	'/api/kf/branding',
]) {
	router.all(path, requireKfConsoleToken(path));
}

// ─── Webhooks from KF Auth ──────────────────────────────────────────

router.post('/api/kf/webhooks', async (req: any, res: any) => {
	const event = req.headers['x-kf-webhook-event'];
	const { data } = req.body;

	if (!event || !data) {
		return res.status(400).json({ error: 'Missing event header or data' });
	}

	try {
		switch (event) {
			case 'user.updated':
				return await handleUserUpdated(data, res);
			case 'user.banned':
				return await handleUserBanned(data, res);
			case 'user.unbanned':
				return await handleUserUnbanned(data, res);
			case 'user.sessions-revoked':
				return await handleUserSessionsRevoked(data, res);
			case 'session.revoked':
				return await handleSessionRevoked(data, res);
			default:
				return res.status(200).json({ ok: true, ignored: true });
		}
	} catch (err) {
		console.error(`Webhook handler error [${event}]:`, err);
		return res.status(500).json({ error: 'Internal error' });
	}
});

// ─── KF Account summary and usage (for the console) ─────────────────

router.get('/api/kf/summary', async (req: any, res: any) => {
	try {
		const { kf_org_id } = req.query;
		if (!kf_org_id || typeof kf_org_id !== 'string') {
			return res.status(400).json({ error: 'kf_org_id is required' });
		}
		return res.json({ accounts: await getKfAccountSummary(kf_org_id) });
	} catch (err) {
		console.error('Summary API error:', err);
		return res.status(500).json({ error: 'Internal error' });
	}
});

/** ?kf_org_id=…[&since=ISO date][&until=ISO date]; the window limits DOI deposits */
router.get('/api/kf/usage', async (req: any, res: any) => {
	try {
		const { kf_org_id, since, until } = req.query;
		if (!kf_org_id || typeof kf_org_id !== 'string') {
			return res.status(400).json({ error: 'kf_org_id is required' });
		}
		const parseDate = (value: unknown) => {
			if (value === undefined) return undefined;
			const date = new Date(String(value));
			return Number.isNaN(date.getTime()) ? null : date;
		};
		const window = { since: parseDate(since), until: parseDate(until) };
		if (window.since === null || window.until === null) {
			return res.status(400).json({ error: 'since and until must be ISO dates' });
		}
		return res.json(
			await getKfAccountUsage(kf_org_id, {
				since: window.since,
				until: window.until,
			}),
		);
	} catch (err) {
		console.error('Usage API error:', err);
		return res.status(500).json({ error: 'Internal error' });
	}
});

// ─── Context listing (for KF Auth playground) ───────────────────────

router.get('/api/kf/contexts', async (req: any, res: any) => {
	try {
		const communities = await Community.findAll({
			attributes: ['subdomain', 'title', 'avatar'],
			order: [['title', 'ASC']],
			limit: 200,
		});

		return res.json(
			communities.map((c: any) => ({
				slug: c.subdomain,
				title: c.title,
				avatar: c.avatar || null,
			})),
		);
	} catch (err) {
		console.error('Contexts listing error:', err);
		return res.status(500).json({ error: 'Internal error' });
	}
});

// ─── Branding API (for KF Auth login page) ───────────────────────────

router.get('/api/kf/branding', async (req: any, res: any) => {
	try {
		const { subdomain, context } = req.query;
		let identifier = context || subdomain;

		if (!identifier) {
			return res.status(400).json({ error: 'subdomain or context param required' });
		}

		// If the identifier looks like a platform hostname, extract the subdomain slug.
		// e.g. "mycommunity.duqduq.org" → "mycommunity", "mycommunity.pubpub.org" → "mycommunity"
		const platformMatch = identifier.match(/^([^.]+)\.(pubpub\.org|duqduq\.org)$/);
		if (platformMatch && platformMatch[1] !== 'www') {
			identifier = platformMatch[1];
		}

		// Try by subdomain slug first
		let community = await Community.findOne({
			where: { subdomain: identifier },
			attributes: [
				'title',
				'avatar',
				'headerLogo',
				'accentColorLight',
				'accentColorDark',
				'subdomain',
			],
		});

		// If not found and identifier looks like a hostname, try as custom domain
		if (!community && identifier.includes('.')) {
			community = await Community.findOne({
				where: { domain: identifier },
				attributes: [
					'title',
					'avatar',
					'headerLogo',
					'accentColorLight',
					'accentColorDark',
					'subdomain',
				],
			});
		}

		if (!community) {
			return res.status(404).json({ error: 'Community not found' });
		}

		return res.json({
			// Fields expected by kf-auth's loadAppContext()
			display_name: community.title,
			logo_url: community.avatar || community.headerLogo || null,
			brand_color: community.accentColorDark || null,
			background_color: community.accentColorLight || null,
			// Extra fields for backwards compat / debugging
			subdomain: community.subdomain,
		});
	} catch (err) {
		console.error('Branding API error:', err);
		return res.status(500).json({ error: 'Internal error' });
	}
});
