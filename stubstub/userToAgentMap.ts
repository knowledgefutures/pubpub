import type { Server } from 'http';

import type { UserWithPrivateFieldsAndHashedPassword } from 'types';

import supertest from 'supertest';

import { __appImmutableListenOnly } from '../server/server';

const APP_HOST = 'www.pubpub.org';

type Cookie = { name: string; value: string; domain: string; isHostOnly: boolean };

const userToAgentMap = new Map();

let server: Server | null = null;

/** Keeps cookies like a browser: for one host, or for a domain when the server names it. */
const createCookieJar = () => {
	let jar: Cookie[] = [];

	const save = (host: string, header: string) => {
		const [pair, ...attributes] = header.split(/;\s*/);
		const [, name, value] = pair.match(/^([^=]*)=(.*)$/)!;
		const getAttribute = (key: string) =>
			attributes
				.map((attribute) => attribute.split('='))
				.find(([attributeKey]) => attributeKey.toLowerCase() === key)?.[1];
		const domainAttribute = getAttribute('domain')?.replace(/^\./, '');
		const domain = domainAttribute ?? host;
		if (domain !== host && !host.endsWith(`.${domain}`)) {
			return;
		}
		const isHostOnly = !domainAttribute;
		const expires = getAttribute('expires');
		jar = jar.filter(
			(c) => !(c.name === name && c.domain === domain && c.isHostOnly === isHostOnly),
		);
		if (!expires || Date.parse(expires) > Date.now()) {
			jar.push({ name, value, domain, isHostOnly });
		}
	};

	const getHeader = (host: string) =>
		jar
			.filter((c) => c.domain === host || (!c.isHostOnly && host.endsWith(`.${c.domain}`)))
			.map((c) => `${c.name}=${c.value}`)
			.join('; ');

	return { save, getHeader };
};

/** A browser that signs the user in on each host it visits, on the first visit. */
const createAgent = (app: Server, user?: UserWithPrivateFieldsAndHashedPassword) => {
	const jar = createCookieJar();
	const logins = new Map<string, Promise<void>>();
	const defaultHeaders: Record<string, string> = { Host: APP_HOST };

	const getHost = (test: supertest.Test) => {
		const host = String(test.get('communityhostname' as any) || test.get('Host' as any));
		return host.split(':')[0].toLowerCase();
	};

	const send = (method: string, path: string, isLogin = false): supertest.Test => {
		const test: supertest.Test = supertest(app)[method](path).set(defaultHeaders);
		const end = test.end.bind(test);
		const start = async (host: string) => {
			if (user && !isLogin) {
				if (!logins.has(host)) logins.set(host, logIn(test, user));
				await logins.get(host);
			}
			const cookies = [test.get('Cookie' as any) as unknown as string, jar.getHeader(host)];
			const header = cookies.filter((c) => c).join('; ');
			if (header) test.set('Cookie', header);
		};
		test.end = ((callback) => {
			const host = getHost(test);
			test.on('response', (res) => {
				for (const header of res.headers['set-cookie'] ?? []) jar.save(host, header);
			});
			start(host).then(
				() => void end(callback),
				(err) => callback?.(err, undefined as any),
			);
			return test;
		}) as typeof test.end;
		return test;
	};

	const logIn = async (
		test: supertest.Test,
		{ email, sha3hashedPassword }: UserWithPrivateFieldsAndHashedPassword,
	) => {
		const login = send('post', '/api/login', true);
		for (const header of ['Host', 'communityhostname']) {
			const value = test.get(header as any) as unknown as string | undefined;
			if (value) login.set(header, value);
		}
		const { status, text } = await login.send({ email, password: sha3hashedPassword });
		if (status !== 201) {
			throw new Error(`Failed to log in user ${email}: ${status} ${text}`);
		}
	};

	const methods = ['get', 'head', 'post', 'put', 'patch', 'delete', 'options'].map((method) => [
		method,
		(path: string) => send(method, path),
	]);
	const agent = {
		...Object.fromEntries(methods),
		set: (name: string, value: string) => {
			defaultHeaders[name] = value;
			return agent;
		},
	} as unknown as supertest.SuperAgentTest;
	return agent;
};

export const login = async (
	user?: UserWithPrivateFieldsAndHashedPassword,
): Promise<supertest.SuperAgentTest> => {
	server ??= __appImmutableListenOnly.listen();

	if (!user) {
		return createAgent(server);
	}
	if (!userToAgentMap.has(user)) {
		userToAgentMap.set(user, createAgent(server, user));
	}
	return userToAgentMap.get(user);
};

export const clearUserToAgentMap = () => {
	userToAgentMap.clear();
	server?.close();
};
