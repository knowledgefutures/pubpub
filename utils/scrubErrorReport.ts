import type { Breadcrumb, Event, NodeOptions, Span } from '@sentry/node';

import os from 'os';

type Integration = Extract<NodeOptions['integrations'], unknown[]>[number];

const maxTextLength = 1000;
const maxValueLength = 250;
const minSecretLength = 9;
const redacted = '[redacted]';

const plainEnvKeys = new Set(['NODE_ENV', 'PATH', 'HOME', 'PWD', 'SHELL', 'LANG', 'TERM', 'TZ']);
const keptHeaders = new Set(['host', 'user-agent', 'content-type', 'content-length']);
const keptContexts = new Set(['app', 'cloud_resource', 'culture', 'device', 'os', 'runtime']);
const keptTraceFields = ['trace_id', 'span_id', 'parent_span_id', 'op', 'status', 'origin'];
const droppedDataKeys = new Set(['http.query', 'http.fragment']);
const droppedIntegrations = new Set(['Console', 'LocalVariables']);

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const tmpPaths = new RegExp(
	`(?<![\\w.-])(?:${[os.tmpdir(), '/tmp', '/var/tmp', '/var/folders', '/private/var/folders']
		.map(escapeRegExp)
		.join('|')})/[^\\s'"\`,;)\\]]*`,
	'g',
);
const sqlLiterals = /'(?:[^']|'')*'/g;

type Scrub = (text: string, max?: number) => string;

/** Replaces tmp paths and env values, then caps the length. */
const createScrub = (): Scrub => {
	const secrets = Object.entries(process.env)
		.filter(([key, value]) => !plainEnvKeys.has(key) && (value?.length ?? 0) >= minSecretLength)
		.map(([, value]) => value as string)
		.sort((a, b) => b.length - a.length);
	return (text, max = maxTextLength) => {
		let scrubbed = text.replace(tmpPaths, '<tmp>');
		for (const secret of secrets) {
			scrubbed = scrubbed.split(secret).join(redacted);
		}
		return scrubbed.length > max ? `${scrubbed.slice(0, max)}…` : scrubbed;
	};
};

const scrubUrl = (url: string, scrub: Scrub) =>
	scrub(url.replace(/[?#][\s\S]*$/, '').replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1'));

/** Keeps scalar values only; objects and arrays may carry payloads. */
const scrubValues = (values: Record<string, unknown>, scrub: Scrub) => {
	const kept: Record<string, string | number | boolean> = {};
	for (const [key, value] of Object.entries(values)) {
		if (droppedDataKeys.has(key)) {
			continue;
		}
		if (typeof value === 'string') {
			kept[key] = key === 'url' ? scrubUrl(value, scrub) : scrub(value, maxValueLength);
		} else if (typeof value === 'number' || typeof value === 'boolean') {
			kept[key] = value;
		}
	}
	return kept;
};

const pick = (values: Record<string, unknown>, keys: Iterable<string>) => {
	const picked: Record<string, unknown> = {};
	for (const key of keys) {
		if (values[key] !== undefined) {
			picked[key] = values[key];
		}
	}
	return picked;
};

const scrubRequest = (request: NonNullable<Event['request']>, scrub: Scrub) => {
	const headers = Object.entries(request.headers ?? {})
		.filter(([name]) => keptHeaders.has(name.toLowerCase()))
		.map(([name, value]) => [name, scrub(String(value), maxValueLength)]);
	return {
		method: request.method,
		url: request.url && scrubUrl(request.url, scrub),
		headers: Object.fromEntries(headers),
	};
};

const scrubContexts = (contexts: NonNullable<Event['contexts']>) => {
	const kept: NonNullable<Event['contexts']> = pick(contexts, keptContexts) as any;
	if (contexts.trace) {
		kept.trace = pick(contexts.trace, keptTraceFields) as typeof contexts.trace;
	}
	return kept;
};

const scrubSpan = (span: Span, scrub: Scrub) => {
	const json: Record<string, any> = typeof span.toJSON === 'function' ? span.toJSON() : span;
	const description: string | undefined = json.description;
	return {
		...json,
		description:
			description &&
			scrub(
				json.op?.startsWith('db') ? description.replace(sqlLiterals, "'?'") : description,
			),
		data: json.data && scrubValues(json.data, scrub),
		tags: json.tags && scrubValues(json.tags, scrub),
	};
};

export const scrubBreadcrumb = (
	breadcrumb: Breadcrumb,
	scrub = createScrub(),
): Breadcrumb | null => {
	if (
		breadcrumb.category === 'console' &&
		breadcrumb.message?.trimStart().startsWith('[converter]')
	) {
		return null;
	}
	return {
		...breadcrumb,
		message: breadcrumb.message && scrub(breadcrumb.message),
		data: breadcrumb.data && scrubValues(breadcrumb.data, scrub),
	};
};

/** What an error or transaction report keeps: no request bodies, cookies, payloads or env values. */
export const scrubEvent = <T extends Event>(event: T): T => {
	const scrub = createScrub();
	return {
		...event,
		message: event.message && scrub(event.message),
		logentry: event.logentry?.message ? { message: scrub(event.logentry.message) } : undefined,
		transaction: event.transaction && scrub(event.transaction),
		exception: event.exception && {
			values: event.exception.values?.map((exception) => ({
				...exception,
				value: exception.value && scrub(exception.value),
				stacktrace: exception.stacktrace && {
					...exception.stacktrace,
					frames: exception.stacktrace.frames?.map(({ vars: _vars, ...frame }) => frame),
				},
			})),
		},
		breadcrumbs: event.breadcrumbs
			?.map((breadcrumb) => scrubBreadcrumb(breadcrumb, scrub))
			.filter((breadcrumb) => breadcrumb !== null),
		request: event.request && scrubRequest(event.request, scrub),
		contexts: event.contexts && scrubContexts(event.contexts),
		extra: event.extra && scrubValues(event.extra, scrub),
		tags: event.tags && scrubValues(event.tags, scrub),
		user: event.user?.id === undefined ? undefined : { id: event.user.id },
		spans: event.spans?.map((span) => scrubSpan(span, scrub)) as Span[] | undefined,
	};
};

/** Sentry.init options that scrub every report and leave console output and locals uncaptured. */
export const scrubbedReportOptions = (integrations: Integration[] = []): Partial<NodeOptions> => ({
	beforeSend: (event) => scrubEvent(event),
	beforeSendTransaction: (event) => scrubEvent(event),
	beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
	includeLocalVariables: false,
	sendDefaultPii: false,
	// Reports are capped here, after redaction.
	maxValueLength: 100_000,
	integrations: (defaults) => [
		...defaults.filter((integration) => !droppedIntegrations.has(integration.name)),
		...integrations,
	],
});
