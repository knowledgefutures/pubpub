const escape = (value: unknown) =>
	String(value ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');

/** Template tag for Slack text that escapes the values put into it. */
export const mrkdwn = (strings: TemplateStringsArray, ...values: unknown[]) =>
	strings.reduce((text, part, index) => text + escape(values[index - 1]) + part);
