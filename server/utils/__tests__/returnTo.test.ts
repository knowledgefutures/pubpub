import { safeReturnTo } from '../returnTo';

describe('safeReturnTo', () => {
	it.each([
		'/',
		'/pub/x?access=1#comments',
		'/login?redirect=//elsewhere.example',
	])('keeps %s', (path) => {
		expect(safeReturnTo(path)).toBe(path);
	});

	it.each([
		'//elsewhere.example',
		'/\\elsewhere.example/x',
		'/\t/elsewhere.example',
		'/x/..//elsewhere.example',
		'https://elsewhere.example',
		'pub/x',
		['/pub/x'],
		undefined,
	])('replaces %j', (value) => {
		expect(safeReturnTo(value)).toBe('/');
	});
});
