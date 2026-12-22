const possible = 'abcdefghijklmnopqrstuvwxyz0123456789';
const maxByte = 256 - (256 % possible.length);

export const generateHash = (length) => {
	const tokenLength = length || 32;

	let hash = '';
	while (hash.length < tokenLength) {
		for (const byte of globalThis.crypto.getRandomValues(new Uint8Array(tokenLength))) {
			if (byte < maxByte && hash.length < tokenLength) {
				hash += possible[byte % possible.length];
			}
		}
	}
	return hash;
};

export const generateAccessHash = () => generateHash(20);
