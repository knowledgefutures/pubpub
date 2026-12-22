import { mkdtemp, readFile } from 'fs/promises';
import os from 'os';
import path from 'path';

import { sleep } from 'utils/promises';

import { runCommand } from '../runJob';

describe('runCommand', () => {
	it('waits for a command and reports how it ended', async () => {
		await expect(runCommand('true', { timeoutMs: 5000 })).resolves.toBeUndefined();
		await expect(runCommand('exit 3', { timeoutMs: 5000 })).rejects.toThrow('code 3');
	});

	it('stops a command and its children when the time is up', async () => {
		const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'run-job-')), 'ticks');
		const child = `trap '' TERM; while true; do echo tick >> ${file}; sleep 0.05; done`;
		await expect(
			runCommand(`sh -c "${child}"; true`, { timeoutMs: 300, graceMs: 200 }),
		).rejects.toThrow('Stopped after');
		await sleep(200);
		const ticks = await readFile(file, 'utf8');
		await sleep(300);
		expect(await readFile(file, 'utf8')).toEqual(ticks);
	});
});
