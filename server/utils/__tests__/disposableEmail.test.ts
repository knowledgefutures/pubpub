import { getEmailDomain, isDisposableEmail } from '../disposableEmail';

describe('isDisposableEmail', () => {
	it('reads very long values quickly', () => {
		const start = performance.now();
		expect(isDisposableEmail(`a@${'.'.repeat(80_000)}a`)).toBe(false);
		expect(isDisposableEmail(`a@${'a.'.repeat(40_000)}com`)).toBe(false);
		expect(performance.now() - start).toBeLessThan(500);
	});

	it('matches domains from the vendored list and local additions', () => {
		expect(isDisposableEmail('someone@mailinator.com')).toBe(true);
		expect(isDisposableEmail('someone@euploading.com')).toBe(true);
		expect(isDisposableEmail('someone@knyda.com')).toBe(true);
		expect(isDisposableEmail('someone@kosave.com')).toBe(true);
	});

	it('matches subdomains and ignores case and surrounding space', () => {
		expect(isDisposableEmail('someone@mx.Kosave.COM')).toBe(true);
		expect(isDisposableEmail('  Someone@KNYDA.com  ')).toBe(true);
		expect(isDisposableEmail('someone@knyda.com.')).toBe(true);
	});

	it('allows ordinary domains', () => {
		expect(isDisposableEmail('someone@gmail.com')).toBe(false);
		expect(isDisposableEmail('someone@mit.edu')).toBe(false);
		expect(isDisposableEmail('someone@notkosave.com')).toBe(false);
		expect(isDisposableEmail('someone@kosave.com.example.org')).toBe(false);
	});

	it('handles missing or malformed input', () => {
		expect(isDisposableEmail(undefined)).toBe(false);
		expect(isDisposableEmail(null)).toBe(false);
		expect(isDisposableEmail('')).toBe(false);
		expect(isDisposableEmail('no-at-sign')).toBe(false);
		expect(isDisposableEmail('someone@')).toBe(false);
		expect(getEmailDomain('a@b@Kosave.com')).toBe('kosave.com');
	});
});
