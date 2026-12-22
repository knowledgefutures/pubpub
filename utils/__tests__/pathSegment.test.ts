import { pathSegment } from '../pathSegment';

it.each([
	['demo.pubpub.org', 'demo.pubpub.org'],
	['pp-li-0a1b', 'pp-li-0a1b'],
	['../other#', '..%2Fother%23'],
	['a?b=c', 'a%3Fb%3Dc'],
])('encodes %s as one segment', (value, expected) => {
	expect(pathSegment(value)).toBe(expected);
	expect(new URL(`https://api.example.org/a/${pathSegment(value)}`).pathname).toBe(
		`/a/${expected}`,
	);
});

it.each(['', '.', '..'])('refuses "%s"', (value) => {
	expect(() => pathSegment(value)).toThrow();
});
