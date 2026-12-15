import { spawn } from 'child_process';

export type Tool = 'pandoc' | 'pdftoppm' | 'pdfinfo' | 'convert';

export type ToolResult =
	| { ok: true; stdout: Buffer }
	| { ok: false; reason: 'failed' | 'timed_out' | 'too_large' };

type RunOptions = {
	cwd: string;
	timeoutMs: number;
	maxStdoutBytes?: number;
	stdin?: string | Buffer;
	/** Caps the address space of tools that are not pandoc (Linux only). */
	maxMemoryBytes?: number;
	/** Names the call in logs. */
	label?: string;
};

const stderrLogBytes = 2000;
const basePath = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/** What a converter process sees of the environment. */
export const toolEnv = (home: string): NodeJS.ProcessEnv => ({
	PATH: process.platform === 'linux' ? basePath : `${basePath}:${process.env.PATH ?? ''}`,
	HOME: home,
	LANG: 'C.UTF-8',
});

/** Converter stderr for our logs only: capped, single-line, with long tokens masked. */
export const redactForLog = (text: string, maxBytes = stderrLogBytes) =>
	text
		.slice(0, maxBytes)
		.replace(/[^\x20-\x7e]+/g, ' ')
		.replace(/\b([A-Z][A-Z0-9_]{2,})=\S+/g, '$1=[redacted]')
		.replace(/[A-Za-z0-9+/_=-]{32,}/g, '[redacted]')
		.trim();

const withMemoryLimit = (command: Tool, args: string[], maxMemoryBytes?: number) => {
	if (!maxMemoryBytes || process.platform !== 'linux') {
		return { file: command as string, argv: args };
	}
	return { file: 'prlimit', argv: [`--as=${maxMemoryBytes}`, '--', command, ...args] };
};

/** Runs a tool with no shell, a minimal env and a deadline; stderr goes to logs only. */
export const runTool = (command: Tool, args: string[], options: RunOptions) =>
	new Promise<ToolResult>((resolve) => {
		const { cwd, timeoutMs, stdin, label = command } = options;
		const maxStdoutBytes = options.maxStdoutBytes ?? 64 * 1024 * 1024;
		const { file, argv } = withMemoryLimit(command, args, options.maxMemoryBytes);
		const child = spawn(file, argv, {
			cwd,
			env: toolEnv(cwd),
			stdio: ['pipe', 'pipe', 'pipe'],
			detached: true,
		});
		const stdout: Buffer[] = [];
		let stdoutBytes = 0;
		let stderr = '';
		let outcome: 'timed_out' | 'too_large' | null = null;

		const kill = () => {
			try {
				// The negative pid is the process group that `detached` started.
				process.kill(-(child.pid as number), 'SIGKILL');
			} catch {
				child.kill('SIGKILL');
			}
		};

		const timer = setTimeout(() => {
			outcome = outcome ?? 'timed_out';
			kill();
		}, timeoutMs);

		child.stdout.on('data', (chunk: Buffer) => {
			stdoutBytes += chunk.length;
			if (stdoutBytes > maxStdoutBytes) {
				outcome = outcome ?? 'too_large';
				kill();
				return;
			}
			stdout.push(chunk);
		});
		child.stderr.on('data', (chunk: Buffer) => {
			if (stderr.length < stderrLogBytes) {
				stderr += chunk.toString('utf8');
			}
		});
		child.stdin.on('error', () => {});
		child.stdin.end(stdin ?? '');

		const finish = (code: number | null, signal: string | null) => {
			clearTimeout(timer);
			if (outcome) {
				console.error(`[converter] ${label} ${outcome}`);
				resolve({ ok: false, reason: outcome });
				return;
			}
			if (code !== 0) {
				console.error(
					`[converter] ${label} failed (code ${code}, signal ${signal}): ${redactForLog(stderr)}`,
				);
				resolve({ ok: false, reason: 'failed' });
				return;
			}
			resolve({ ok: true, stdout: Buffer.concat(stdout) });
		};

		child.on('error', () => {
			clearTimeout(timer);
			console.error(`[converter] ${label} could not start`);
			resolve({ ok: false, reason: 'failed' });
		});
		child.on('close', finish);
	});
