const passedOn = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR'];

/** What pandoc and the other converters see of the environment: none of the app's values. */
export const converterEnv = (): NodeJS.ProcessEnv =>
	Object.fromEntries(
		passedOn.flatMap((key) =>
			process.env[key] === undefined ? [] : [[key, process.env[key]]],
		),
	);
