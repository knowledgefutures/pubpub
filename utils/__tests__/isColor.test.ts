import { communityUpdateSchema } from 'utils/api/schemas/community';
import { isColor } from 'utils/isColor';

const colors = ['#fff', '#2D2E2F', '#2D2E2Fcc', 'black', 'transparent', 'rgba(0, 0, 0, 0.65)'];

describe('isColor', () => {
	it.each([...colors, 'rgb(1,2,3)', 'hsl(120, 50%, 50%)'])('accepts %s', (value) => {
		expect(isColor(value)).toBe(true);
	});

	it.each([
		'',
		'zzz',
		'#12',
		'red;}</style>',
		'red1',
		'url(x)',
		`#fff${' '.repeat(100)}`,
		null,
		1,
	])('refuses %s', (value) => {
		expect(isColor(value)).toBe(false);
	});
});

describe('community colors', () => {
	const communityId = '6e1f6a5e-6a0b-4d2c-8b1e-0b8f1f6f7a10';
	const parse = (value: object) =>
		communityUpdateSchema.safeParse({ communityId, ...value }).success;

	it('accepts colors, and an empty banner color', () => {
		expect(parse({ accentColorDark: '#2D2E2F', accentColorLight: 'white' })).toBe(true);
		expect(parse({ heroBackgroundColor: '', heroTextColor: null })).toBe(true);
		expect(parse({ heroBackgroundColor: '#fdfaf4' })).toBe(true);
	});

	it('refuses other values', () => {
		expect(parse({ accentColorDark: 'zzz' })).toBe(false);
		expect(parse({ accentColorLight: '' })).toBe(false);
		expect(parse({ heroBackgroundColor: 'red;}' })).toBe(false);
		expect(parse({ heroTextColor: 'red;}' })).toBe(false);
	});
});
