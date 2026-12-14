import fs from 'fs';
import tmp from 'tmp-promise';

export const getTmpDirectoryPath = async () => {
	const tmpDirPossiblySymlinked = await tmp.dir();
	return fs.realpathSync(tmpDirPossiblySymlinked.path);
};
