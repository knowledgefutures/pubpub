import fs from 'fs';
import path from 'path';

export const DISPOSABLE_EMAIL_MESSAGE = 'Please sign up with a permanent email address.';

export class DisposableEmailError extends Error {
	constructor() {
		super(DISPOSABLE_EMAIL_MESSAGE);
	}
}

// Local additions to the vendored list.
const LOCAL_DISPOSABLE_DOMAINS = [
	'alexida.com',
	'cmhvzylmfc.com',
	'comfythings.com',
	'euploading.com',
	'fenxz.com',
	'gghs96.org',
	'knyda.com',
	'kosave.com',
	'kvegg.com',
	'mailto.plus',
	'pariag.com',
	'rustyload.com',
];

let disposableDomains: Set<string> | null = null;

const getDisposableDomains = () => {
	if (!disposableDomains) {
		const vendored = fs
			.readFileSync(path.join(__dirname, 'disposableEmailDomains.txt'), 'utf8')
			.split('\n')
			.map((line) => line.trim().toLowerCase())
			.filter((line) => line && !line.startsWith('#'));
		disposableDomains = new Set([...vendored, ...LOCAL_DISPOSABLE_DOMAINS]);
	}
	return disposableDomains;
};

const MAX_EMAIL_LENGTH = 254;

export const getEmailDomain = (email: unknown): string | null => {
	if (typeof email !== 'string' || email.length > MAX_EMAIL_LENGTH) return null;
	const at = email.lastIndexOf('@');
	if (at === -1) return null;
	const domain = email
		.slice(at + 1)
		.trim()
		.toLowerCase()
		.replace(/\.+$/, '');
	return domain || null;
};

/** True when the email's domain, or any parent domain of it, is a known disposable provider. */
export const isDisposableEmail = (email: unknown): boolean => {
	const domain = getEmailDomain(email);
	if (!domain) return false;
	const domains = getDisposableDomains();
	const labels = domain.split('.');
	for (let i = 0; i < labels.length - 1; i++) {
		if (domains.has(labels.slice(i).join('.'))) return true;
	}
	return false;
};
