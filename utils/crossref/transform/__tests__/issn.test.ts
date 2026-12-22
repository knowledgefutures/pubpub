import normalizeIssn from '../issn';

describe('normalizeIssn', () => {
	it('reads an ISSN with a label', () => {
		expect(normalizeIssn('ISSN 2753-2380 (online)')).toBe('27532380');
	});

	it('reads long values quickly', () => {
		const start = performance.now();
		expect(normalizeIssn(`1234-5678${' '.repeat(3000)}x`)).toBeNull();
		expect(performance.now() - start).toBeLessThan(100);
	});
});
