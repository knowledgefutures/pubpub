import { createChallenge, extractParams, verifySolution } from 'altcha-lib';

import { env } from 'server/env';
import { isProd } from 'utils/environment';

/**
 * captcha + honeypot system
 *
 * captcha (altcha):
 *   proof-of-work challenge verified server-side via HMAC. in prod, ALTCHA_HMAC_KEY
 *   must be set. in dev/test the fallback key is used automatically.
 *   set BYPASS_CAPTCHA=true to skip verification entirely (useful in tests).
 *   to test captcha behavior specifically, unset BYPASS_CAPTCHA and use altcha-lib
 *   to generate a valid payload with getAltchaHmacKey().
 *
 * honeypot:
 *   hidden form fields with natural-looking names (e.g. "title", "description").
 *   the client maps the value to `_honeypot` in the request body.
 *   if filled, the user is tagged as confirmed-spam via handleHoneypotTriggered.
 *   see server/utils/honeypot.ts.
 */

const DEV_HMAC_KEY = 'dev-altcha-hmac-key-do-not-use-in-production';

export const getAltchaHmacKey = (): string => {
	const key = env.ALTCHA_HMAC_KEY;
	if (isProd() && !key) {
		throw new Error('ALTCHA_HMAC_KEY must be set in production');
	}
	return key ?? DEV_HMAC_KEY;
};

export const isCaptchaBypassed = (): boolean => env.BYPASS_CAPTCHA;

const MAX_NUMBER = 100000;
const EXPIRES_AFTER_MS = 10 * 60 * 1000;

export const createCaptchaChallenge = () =>
	createChallenge({
		hmacKey: getAltchaHmacKey(),
		maxNumber: MAX_NUMBER,
		expires: new Date(Date.now() + EXPIRES_AFTER_MS),
	});

// Signatures of accepted solutions and when they expire, per process.
const usedSignatures = new Map<string, number>();

const markSolutionUsed = (payload: string) => {
	const now = Date.now();
	for (const [signature, expiresAt] of usedSignatures) {
		if (expiresAt > now) break;
		usedSignatures.delete(signature);
	}
	const { signature } = JSON.parse(atob(payload));
	const expires = Number(extractParams(payload).expires) * 1000;
	if (!expires || usedSignatures.has(signature)) return false;
	usedSignatures.set(signature, expires);
	return true;
};

export const verifyCaptchaPayload = async (payload: unknown): Promise<boolean> => {
	if (isCaptchaBypassed()) return true;
	if (!payload || typeof payload !== 'string') return false;
	const hmacKey = getAltchaHmacKey();
	try {
		return (await verifySolution(payload, hmacKey)) && markSolutionUsed(payload);
	} catch {
		return false;
	}
};
