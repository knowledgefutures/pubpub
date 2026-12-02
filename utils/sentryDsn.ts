/** Where server errors go before the console hands out KF_WHISTLE_URL. */
const SENTRY_DSN = 'https://abe1c84bbb3045bd982f9fea7407efaa@sentry.io/1505439';

/**
 * The DSN for Sentry.init: Whistle's Sentry intake when the console gave this
 * deploy KF_WHISTLE_URL (`https://<instance>:<key>@<host>/`), else Sentry.
 * Same as `sentryDsn` in @knowledgefutures/sdk/whistle.
 */
export function sentryDsn(whistleUrl = process.env.KF_WHISTLE_URL): string {
	if (!whistleUrl) return SENTRY_DSN;
	try {
		const u = new URL(whistleUrl);
		const key = decodeURIComponent(u.password);
		if (!/^https?:$/.test(u.protocol) || !/^\w+$/.test(key)) return SENTRY_DSN;
		return `${u.protocol}//${key}@${u.host}/1`;
	} catch {
		return SENTRY_DSN;
	}
}
