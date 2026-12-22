import { contentTypeFor, matchesExtension, sniffFileType } from 'utils/fileSignatures';

const bytes = (...parts: (string | number[])[]) =>
	Buffer.concat(
		parts.map((part) => (typeof part === 'string' ? Buffer.from(part) : Buffer.from(part))),
	);

describe('sniffFileType', () => {
	it.each([
		['png', bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'rest')],
		['jpeg', bytes([0xff, 0xd8, 0xff, 0xe0])],
		['gif', bytes('GIF89a...')],
		['webp', bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 ')],
		['pdf', bytes('%PDF-1.7\n')],
		['zip', bytes([0x50, 0x4b, 0x03, 0x04])],
		['svg', bytes('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
		['text', bytes('<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/hosts">]><svg>&x;</svg>')],
		['text', bytes('<html><script>alert(1)</script></html>')],
		['unknown', bytes([0, 1, 2, 3])],
	])('reads %s', (type, data) => {
		expect(sniffFileType(data)).toBe(type);
	});
});

describe('SVG comments', () => {
	it('reads an SVG after an XML header and comments', () => {
		const svg = '<?xml version="1.0"?>\n<!-- one -->\n<!-- two - -- three --><svg></svg>';
		expect(sniffFileType(bytes(svg))).toBe('svg');
	});

	it.each([
		['many comments', '<!---->'.repeat(500)],
		['an unclosed comment', '<!--'.repeat(1000)],
		['spaces between comments', `<!---->${' '.repeat(500)}`.repeat(8)],
	])('reads %s quickly', (_, text) => {
		const start = performance.now();
		expect(sniffFileType(bytes(text))).toBe('text');
		expect(performance.now() - start).toBeLessThan(100);
	});
});

describe('matchesExtension', () => {
	it('checks bytes against the extension', () => {
		expect(matchesExtension(bytes('%PDF-1.4'), 'pdf')).toBe(true);
		expect(matchesExtension(bytes('<html></html>'), 'png')).toBe(false);
		expect(matchesExtension(bytes('<svg></svg>'), 'html')).toBe(false);
		expect(matchesExtension(bytes([0x50, 0x4b, 0x03, 0x04]), 'DOCX')).toBe(true);
		expect(matchesExtension(bytes('anything'), 'exe')).toBe(false);
	});
});

describe('contentTypeFor', () => {
	it('takes the type from the bytes', () => {
		expect(contentTypeFor(bytes([0xff, 0xd8, 0xff, 0xe0]), 'jpg')).toBe('image/jpeg');
		expect(contentTypeFor(bytes('<svg></svg>'), '.SVG')).toBe('image/svg+xml');
		expect(contentTypeFor(bytes('%PDF-1.7'), 'pdf')).toBe('application/pdf');
		expect(contentTypeFor(bytes([0x50, 0x4b, 0x03, 0x04]), 'epub')).toBe(
			'application/epub+zip',
		);
		expect(contentTypeFor(bytes('<html></html>'), 'html')).toBe('text/html; charset=utf-8');
	});

	it('is null when the bytes and extension disagree', () => {
		expect(contentTypeFor(bytes('<html></html>'), 'png')).toBeNull();
		expect(contentTypeFor(bytes('%PDF-1.7'), 'html')).toBeNull();
		expect(contentTypeFor(bytes('<svg></svg>'), '')).toBeNull();
		expect(
			contentTypeFor(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'emf'),
		).toBeNull();
	});
});
