import { sentryDsn } from 'utils/sentryDsn';

describe('sentryDsn', () => {
	it('sends to Whistle when the console gave this deploy KF_WHISTLE_URL', () => {
		expect(sentryDsn('https://kf_abc:key_123@whistle.kfutures.org/')).toBe(
			'https://key_123@whistle.kfutures.org/1',
		);
	});

	it('stays on Sentry without one, or with one a DSN cannot carry', () => {
		const sentry = 'https://abe1c84bbb3045bd982f9fea7407efaa@sentry.io/1505439';
		expect(sentryDsn('')).toBe(sentry);
		expect(sentryDsn('not a url')).toBe(sentry);
		expect(sentryDsn('https://kf_abc:a-b@whistle.kfutures.org/')).toBe(sentry);
	});
});
