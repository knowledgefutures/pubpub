/** One-time tokens that carry a login from the app's own host to a community's. */

import type { Request } from 'express';

import type { StaffVisit } from 'types';

import * as crypto from 'node:crypto';
import { QueryTypes } from 'sequelize';

import { Community } from 'server/models';
import { sequelize } from 'server/sequelize';
import { getPublicHost } from 'server/utils/publicHost';
import { isDuqDuq } from 'utils/environment';

import { decryptPayload, encryptPayload } from './oidc.server';

const SESSION_SET_TTL_MS = 30_000;

// Used tokens go in the session store's table, which every replica shares and the store prunes.
const USED_TOKEN_PREFIX = 'session-set:';

export type SessionSetData = {
	u: string;
	r: string;
	s?: string | null;
	rt?: string | null;
	/** Mark of the browser that started the login on this host */
	m?: string;
	again?: boolean;
	/** A staff visit to start with the session */
	v?: StaffVisit;
};

type SessionSetPayload = SessionSetData & { h: string; n: string; exp: number };

/** Returns true if the host is a platform subdomain (*.pubpub.org or *.duqduq.org). */
export function isPlatformSubdomain(host: string): boolean {
	return host.endsWith('.pubpub.org') || host.endsWith('.duqduq.org');
}

function appHostname(): string | null {
	try {
		return new URL(process.env.APP_URL ?? 'http://localhost:9876').hostname;
	} catch {
		return null;
	}
}

export function isAppHost(req: Request): boolean {
	// In development `localhost` holds the host the browser asked for.
	const devHost = String(req.headers.localhost ?? '').split(':')[0];
	const app = appHostname();
	return app !== null && [getPublicHost(req), devHost].includes(app);
}

/** A community's address on the platform, whether or not it has a custom domain. */
export const getPlatformHost = (subdomain: string) =>
	`${subdomain}.${isDuqDuq() ? 'duqduq.org' : 'pubpub.org'}`;

/** False in local development, where one host serves the app and a community. */
export const hasCommunityHosts = () => isPlatformSubdomain(appHostname() ?? '');

/** Whether a login for this host needs a session of its own, made there. */
export const isCommunityHost = (host: string): boolean =>
	hasCommunityHosts() && host !== appHostname();

/** A host a login may return to: a platform subdomain, the app itself, or a community's custom domain. */
export async function isKnownHost(host: unknown): Promise<boolean> {
	if (typeof host !== 'string' || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return false;
	if (isPlatformSubdomain(host) || host === appHostname()) return true;
	const community = await Community.findOne({ where: { domain: host }, attributes: ['id'] });
	return community !== null;
}

/** Seal a one-time session-set token that only `host` can redeem. */
export function createSessionSetToken(host: string, data: SessionSetData): string {
	const payload: SessionSetPayload = {
		...data,
		h: host,
		n: crypto.randomBytes(16).toString('base64url'),
		exp: Date.now() + SESSION_SET_TTL_MS,
	};
	return encryptPayload(payload);
}

/** Record the token's nonce; false if another request already did. */
async function claimNonce(nonce: string, exp: number): Promise<boolean> {
	const rows = await sequelize.query(
		`INSERT INTO "Sessions" (sid, expires, data, "createdAt", "updatedAt")
		 VALUES (:sid, :expires, '{}', NOW(), NOW())
		 ON CONFLICT (sid) DO NOTHING
		 RETURNING sid`,
		{
			replacements: { sid: `${USED_TOKEN_PREFIX}${nonce}`, expires: new Date(exp) },
			type: QueryTypes.SELECT,
		},
	);
	return rows.length === 1;
}

export type RedeemResult =
	| { ok: true; data: SessionSetData }
	| { ok: false; reason: 'invalid' | 'expired' | 'used' };

/** Redeem a session-set token on `host`, at most once. */
export async function redeemSessionSetToken(token: unknown, host: string): Promise<RedeemResult> {
	if (typeof token !== 'string') return { ok: false, reason: 'invalid' };
	const payload = decryptPayload<SessionSetPayload>(token);
	if (!payload?.u || typeof payload.n !== 'string' || payload.h !== host) {
		return { ok: false, reason: 'invalid' };
	}
	if (!(Date.now() <= payload.exp)) return { ok: false, reason: 'expired' };
	if (!(await claimNonce(payload.n, payload.exp))) return { ok: false, reason: 'used' };
	const { u, r, s, rt, m, again, v } = payload;
	return { ok: true, data: { u, r, s, rt, m, again, v } };
}
