import { mainSiteUrl } from 'utils/canonicalUrls';
import { setEnvironment } from 'utils/environment';

afterEach(() => setEnvironment(false, false, false));

it("links to the main site from a community's host", () => {
	setEnvironment(true, false, false);
	expect(mainSiteUrl('/superadmin')).toBe('https://www.pubpub.org/superadmin');
	setEnvironment(false, true, false);
	expect(mainSiteUrl('/superadmin')).toBe('https://www.duqduq.org/superadmin');
});

it('stays on the current host in development', () => {
	expect(mainSiteUrl('/superadmin')).toBe('/superadmin');
});
