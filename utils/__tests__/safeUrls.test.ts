import { safeEmbedUrl, safeHref, safeSitePath } from 'utils/safeUrls';

describe('safeHref', () => {
	it.each([
		'https://example.com/a?b=c#d',
		'http://example.com',
		'mailto:a@example.com',
		'/pub/a',
		'#b',
		'?c=d',
		'//example.com',
		'signup',
		'',
	])('keeps %s', (url) => {
		expect(safeHref(url)).toEqual(url);
	});

	it.each([
		'javascript:run()',
		' JavaScript:run()',
		'java\nscript:run()',
		'\u0001javascript:run()',
		'data:text/html,a',
		'vbscript:run()',
		null,
		undefined,
		['javascript:run()'],
	])('drops %s', (url) => {
		expect(safeHref(url)).toBeUndefined();
	});
});

describe('safeEmbedUrl', () => {
	it('keeps web pages and data documents', () => {
		const url = 'data:text/html;charset=utf-8,%3Cblockquote%3E';
		expect(safeEmbedUrl(url)).toEqual(url);
		expect(safeEmbedUrl('https://player.vimeo.com/video/1')).toEqual(
			'https://player.vimeo.com/video/1',
		);
	});

	it('drops everything else', () => {
		expect(safeEmbedUrl('javascript:run()')).toBeUndefined();
		expect(safeEmbedUrl('blob:https://example.com/a')).toBeUndefined();
	});
});

describe('safeSitePath', () => {
	it('keeps paths on the current site', () => {
		expect(safeSitePath('/pub/a?b=c')).toEqual('/pub/a?b=c');
		expect(safeSitePath('/')).toEqual('/');
	});

	it.each([
		'javascript:run()',
		'//example.com',
		'/\\example.com',
		'/\t/example.com',
		'a',
		'',
		null,
	])('drops %j', (path) => {
		expect(safeSitePath(path)).toBeUndefined();
	});
});
