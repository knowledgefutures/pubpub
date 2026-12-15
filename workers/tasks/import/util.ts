import fs from 'fs-extra';
import path from 'path';

export const extensionFor = (filePath) => filePath.split('.').pop().toLowerCase();

export const getFullPathsInDir = (dir) => {
	let paths: string[] = [];
	fs.readdirSync(dir).forEach((file) => {
		const fullPath = path.join(dir, file);
		if (fs.lstatSync(fullPath).isDirectory()) {
			paths = paths.concat(getFullPathsInDir(fullPath));
		} else {
			paths.push(fullPath);
		}
	});
	return paths;
};
