import { type ChildProcess, spawn } from 'child_process';

const killAfterMs = 30 * 1000;

const signalGroup = (child: ChildProcess, signal: NodeJS.Signals) => {
	try {
		process.kill(-child.pid!, signal);
	} catch {
		// already gone
	}
};

/** Runs a shell command, stopping it and everything it started once the time is up. */
export const runCommand = (
	command: string,
	{ timeoutMs, graceMs = killAfterMs }: { timeoutMs: number; graceMs?: number },
) =>
	new Promise<void>((resolve, reject) => {
		const child = spawn(command, { shell: true, detached: true, stdio: 'inherit' });
		let killTimer: NodeJS.Timeout | undefined;
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			signalGroup(child, 'SIGTERM');
			killTimer = setTimeout(() => signalGroup(child, 'SIGKILL'), graceMs);
		}, timeoutMs);
		child.on('error', (err) => {
			clearTimeout(timer);
			reject(err);
		});
		child.on('exit', (code, signal) => {
			clearTimeout(timer);
			if (timedOut) {
				clearTimeout(killTimer);
				signalGroup(child, 'SIGKILL');
				reject(new Error(`Stopped after ${timeoutMs / 1000} seconds: ${command}`));
			} else if (code !== 0) {
				reject(new Error(`Command failed with ${signal ?? `code ${code}`}: ${command}`));
			} else {
				resolve();
			}
		});
	});
