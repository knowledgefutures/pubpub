/**
 * Replace the hashes in shared links to pubs, collections, and pages, and in unfinished signups,
 * and clear those on communities and password resets. Existing links stop working. Reports by
 * default; writes only with --apply.
 *
 *   npm run tools-prod rotateAccessHashes
 *   npm run tools-prod rotateAccessHashes -- --apply
 *   npm run tools-prod rotateAccessHashes -- --unreleased-only --community=<id>
 */
import { rotateAccessHashes } from './utils/rotateAccessHashes';

const apply = process.argv.includes('--apply');
const unreleasedOnly = process.argv.includes('--unreleased-only');
const communityArg = process.argv.find((arg) => arg.startsWith('--community'));
const communityId = communityArg?.split('=')[1];

if (communityArg && !communityId) {
	console.error('Use --community=<id>');
	process.exit(1);
}

rotateAccessHashes({ apply, unreleasedOnly, communityId })
	.then((counts) => {
		console.table(counts);
		console.log(apply ? 'Done: hashes replaced.' : 'Report only: run with --apply to write.');
		process.exit(0);
	})
	.catch((err) => {
		console.error(err.message);
		process.exit(1);
	});
