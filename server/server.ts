import * as Sentry from '@sentry/node';
import CreateSequelizeStore from 'connect-session-sequelize';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type ErrorRequestHandler, Router } from 'express';
import enforce from 'express-sslify';
import noSlash from 'no-slash';
import passport from 'passport';
import path from 'path';

import { scrubbedReportOptions } from 'utils/scrubErrorReport';
import { sentryDsn } from 'utils/sentryDsn';

import { env } from './env';
import { resolveAppCommit } from './utils/appCommit';

const app = express();

const appRouter = Router();

import { getAppCommit, isDuqDuq, isProd, setAppCommit, setEnvironment } from 'utils/environment';

// ACHTUNG: These calls must appear before we import any more of our own code to ensure that
// the environment, and in particular the choice of dev vs. prod, is configured correctly!
setEnvironment(env.PUBPUB_PRODUCTION, env.IS_DUQDUQ, env.IS_QUBQUB);

const appCommit = resolveAppCommit();

if (appCommit) {
	setAppCommit(appCommit);
}

import { errorMiddleware, HTTPStatusError } from 'server/utils/errors';
import { redirectUncached } from 'server/utils/redirectUncached';

if (env.NODE_ENV !== 'test') {
	require('server/utils/serverModuleOverwrite');
}

import { RAW_BODY_PATHS } from './kf/consoleToken';
import { accountRoutes } from './middleware/accountRoutes';
import { communityBanGuard } from './middleware/communityBanGuard';
import { deduplicateSlash } from './middleware/deduplicateSlash';
import { frameHeadersMiddleware } from './middleware/frameHeaders';
import { hostHeadersMiddleware } from './middleware/hostHeaders';
import { importExportPauseGuard } from './middleware/importExportPause';
import { kfSessionCheckMiddleware } from './middleware/kfSessionCheck';
import { rateLimitMiddleware } from './middleware/rateLimits';
import {
	expireOldSessionCookie,
	newSessionOnLogin,
	SESSION_COOKIE,
	sameHostGuard,
	sessionHostMiddleware,
} from './middleware/sessionGuards';
import { singleIdGuard } from './middleware/singleIdGuard';
import { staffRightsMiddleware } from './middleware/staffRights';
import { blocklistMiddleware } from './utils/blocklist';

import './hooks';

import { User } from './models';
import { sequelize, sequelizeSyncPromise } from './sequelize';
import { zoteroAuthStrategy } from './zoteroIntegration/utils/auth';

const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
	if (!(err instanceof Error)) {
		return next(err);
	}

	if (err.message.indexOf('UseCustomDomain:') === 0) {
		const customDomain = err.message.split(':')[1];
		return redirectUncached(res, `https://${customDomain}${req.originalUrl}`);
	}
	// Log the error if we're testing. Normally this is handled in the error middleware, but
	// that isn't active while handling individual requests in a test environment.
	if (env.NODE_ENV === 'test' && !(err instanceof HTTPStatusError)) {
		// biome-ignore lint/suspicious/noConsole: shhhhhh
		console.log('Got an error in an API route while testing:', err);
	}
	return next(err);
};

import { createExpressEndpoints, RequestValidationError } from '@ts-rest/express';

import { contract } from 'utils/api/contract';
import { server } from 'utils/api/server';

appRouter.use(hostHeadersMiddleware({ isProduction: env.NODE_ENV === 'production' }));

// just hardcoded blocking, very bad, but we really need it
// set BLOCKLIST_IP_ADDRESSES to comma separated list of ips (or partial ips) to block
appRouter.use(blocklistMiddleware);

// Fastly terminates TLS at the edge and forwards plain HTTP to the origin,
// marking TLS requests with the `Fastly-SSL` header (see vcl_recv). Both
// express-session (`proxy: true`) and express-sslify (`trustProtoHeader`)
// decide "is this secure?" from `X-Forwarded-Proto` only — if that header
// never reaches us the `Secure` session cookie is silently dropped and the
// user is trapped in a silent re-auth loop. Normalize the proto signal here,
// before any of those run. This only touches the header used for the secure
// decision; req.hostname/req.protocol (and community routing) are untouched.
if (isProd() || isDuqDuq()) {
	appRouter.use((req, _res, next) => {
		if (req.headers['fastly-ssl'] && !req.headers['x-forwarded-proto']) {
			req.headers['x-forwarded-proto'] = 'https';
		}
		next();
	});
}

if (env.NODE_ENV === 'production') {
	Sentry.init({
		dsn: sentryDsn(),
		environment: isProd() ? 'prod' : 'dev',
		release: getAppCommit(),
		tracesSampleRate: 0.05,
		...scrubbedReportOptions([
			new Sentry.Integrations.Http({ tracing: true }),
			new Sentry.Integrations.Postgres(),
			new Sentry.Integrations.Express({ app }),
		]),
	});
	// The Sentry request handler must be the first middleware on the app
	appRouter.use(Sentry.Handlers.requestHandler({ user: ['id', 'slug'] }));
	appRouter.use(Sentry.Handlers.tracingHandler());
	if (!env.DISABLE_SSL_REDIRECT) {
		appRouter.use(enforce.HTTPS({ trustProtoHeader: true }));
	}
}
appRouter.use(deduplicateSlash());
appRouter.use(noSlash());
appRouter.use(
	express.json({
		limit: '50mb',
		inflate: false,
		// The console signs a hash of the raw body; keep it where that is checked.
		verify: (req: any, _res, buf) => {
			if (RAW_BODY_PATHS.has(req.originalUrl.split('?')[0])) req.rawBody = buf;
		},
	}),
);
appRouter.use(express.urlencoded({ limit: '1mb', extended: true, inflate: false }));
appRouter.use(cookieParser());

/* --------------------- */
/* Configure app session */
/* --------------------- */
import session from 'express-session';
import { fromZodError } from 'zod-validation-error';

import { purgeMiddleware } from 'utils/caching/purgeMiddleware';
import { readOnlyMiddleware } from 'utils/caching/readOnlyMiddleware';
import { refreshCacheCookie } from 'utils/caching/refreshCacheCookie';
import { schedulePurge } from 'utils/caching/schedulePurgeWithSentry';

import { abortStorage } from './abort';
import { authTokenMiddleware } from './authToken/authTokenMiddleware';
import { bearerStrategy } from './authToken/strategy';

const SequelizeStore = CreateSequelizeStore(session.Store);

appRouter.use('/api/health', (req, res) => {
	res.status(200).json({ status: 'ok' });
});

appRouter.use(
	session({
		name: SESSION_COOKIE,
		secret: env.SESSION_SECRET ?? 'sessionsecret',
		resave: false,
		saveUninitialized: false,
		// Reset cookie maxAge on every response so the session expires after
		// N minutes of *inactivity* rather than N minutes since login. The
		// store's touch() keeps the DB row in sync without a full resave.
		rolling: true,
		// TLS is terminated at the edge (Fastly) and forwarded as plain HTTP,
		// so without trusting the proxy express-session sees an insecure
		// connection and silently drops the `secure` cookie. This honors
		// X-Forwarded-Proto for the secure-cookie decision ONLY — unlike a
		// global `app.set('trust proxy')`, it leaves req.hostname untouched
		// so community routing keeps working.
		proxy: true,
		store: new SequelizeStore({ db: sequelize }),
		cookie: {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: env.NODE_ENV === 'production',
			maxAge:
				env.NODE_ENV === 'production'
					? 30 * 24 * 60 * 60 * 1000 // 30d prod + duqduq
					: 24 * 60 * 60 * 1000, // 1d dev
		},
	}),
);

/* ------------------- */
/* Configure app login */
/* ------------------- */
appRouter.use(passport.initialize());
appRouter.use(passport.session());
appRouter.use(newSessionOnLogin());

passport.use(User.createStrategy());
passport.use('zotero', zoteroAuthStrategy());
passport.use('bearer', bearerStrategy());

passport.serializeUser(User.serializeUser());
passport.deserializeUser(User.deserializeUser());
/* ---------------- */
/* Server Endpoints */
/* ---------------- */
appRouter.use('/dist', [cors(), express.static(path.join(process.cwd(), 'dist/client'))]);
appRouter.use('/static', express.static(path.join(process.cwd(), 'static')));
appRouter.use('/static', (req, res) => {
	res.status(404).sendFile(path.join(process.cwd(), 'static/404.html'));
});
appRouter.use(
	'/service-worker.js',
	express.static(path.join(process.cwd(), 'static/service-worker.js')),
);
appRouter.use('/favicon.png', express.static(path.join(process.cwd(), 'static/favicon.png')));
appRouter.use('/favicon.ico', express.static(path.join(process.cwd(), 'static/favicon.png')));

// extremely graceful iknow
process.on('uncaughtException', (err) => {
	// just to be sure, not every route is properly `wrap`ped
	if (err.name.includes('DatabaseRequestAbortedError')) {
		return;
	}

	throw err;
});

/** Same as Heroku's default timeout */
const TIMEOUT_MS = env.REQUEST_TIMEOUT_MS;

appRouter.use((req, res, next) => {
	// don't abort requests in test environment
	if (env.NODE_ENV === 'test') {
		return next();
	}

	if (req.path.includes('/api/analytics')) {
		return next();
	}

	const abortController = new AbortController();

	abortStorage.enterWith({ abortController });

	const abort = () => {
		const store = abortStorage.getStore();
		store?.abortController.abort();
	};

	const abortTimeout = setTimeout(abort, TIMEOUT_MS);

	// manually abort the request on close, that frees up connections more quickly if eg user closes the tab
	req.on('close', () => {
		// this is any close event, including us ending the request
		// there's no problem in calling it twice
		abort();
		// clean up
		clearTimeout(abortTimeout);
	});

	return next();
});

/* -------------------- */
/* Set Hostname for Dev */
/* -------------------- */
appRouter.use((req, res, next) => {
	if (req.headers.communityhostname) {
		// @ts-expect-error
		req.headers.host = req.headers.communityhostname;
	}

	const localCommunity = env.PUBPUB_LOCAL_COMMUNITY;
	if (
		localCommunity ||
		req.hostname.includes('localhost') ||
		req.hostname.includes('127.0.0.1')
	) {
		req.headers.localhost = req.headers.host;
		if (localCommunity) {
			req.headers.host = `${localCommunity}.duqduq.org`;
		} else {
			req.headers.host = 'demo.pubpub.org';
		}
	}
	if (req.hostname.indexOf('duqduq.org') > -1) {
		req.headers.host = req.hostname.replace('duqduq.org', 'pubpub.org');
	}
	next();
});

appRouter.use(frameHeadersMiddleware());
appRouter.use(expireOldSessionCookie());
appRouter.use(sessionHostMiddleware());
appRouter.use(sameHostGuard());
appRouter.use(staffRightsMiddleware());
appRouter.use(authTokenMiddleware);

/** Set up purge middleware before api routes are initialized and after hostname is set */
appRouter.use(purgeMiddleware(schedulePurge));
appRouter.use(refreshCacheCookie());

appRouter.use(readOnlyMiddleware());
appRouter.use(importExportPauseGuard());
appRouter.use(kfSessionCheckMiddleware());
appRouter.use(communityBanGuard());

const { customScript: _, ...contractWithoutCustomScript } = contract;

appRouter.use((req, res, next) => {
	const now = process.hrtime.bigint();

	let isLogged = false;
	function logger() {
		if (isLogged) {
			return;
		}
		const durationMs = Number((process.hrtime.bigint() - now) / BigInt(1_000_000));
		const host = req.headers.host ?? 'unknown';
		const userAgent = req.headers['user-agent'] ?? 'unknown';
		const contentLength = res.get('content-length') ?? '-';
		const userId = req.user?.id ?? 'anon';
		const ip = req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? 'unknown';

		console.log(
			`${req.method} ${res.statusCode} ${req.path} ${durationMs}ms | host=${host} | user=${userId} | ip=${ip} | size=${contentLength} | ua=${userAgent} | origin=${req.headers.origin}`,
		);
		isLogged = true;
	}

	res.on('finish', logger);
	res.on('close', logger);
	res.on('error', logger);
	next();
});
appRouter.use(rateLimitMiddleware());
appRouter.use(accountRoutes);
/* ------------------------- */
/* Create ts-rest api routes */
/* ------------------------- */
createExpressEndpoints(contractWithoutCustomScript, server, appRouter, {
	logInitialization: false,

	requestValidationErrorHandler: (err, req, res, next) => {
		if (!(err instanceof RequestValidationError)) {
			next(err);
		}
		const error = Object.values(err).find(Boolean);

		if (!error) {
			next(err);
		}
		const prettifiedError = fromZodError(error);

		if (env.NODE_ENV !== 'production') {
			console.error(prettifiedError);
		}

		return res.status(400).json({
			...prettifiedError,
			message: prettifiedError.message,
		});
	},
	jsonQuery: true,
});

/* ------------- */
/* Import Routes */
/* ------------- */
import { apiRouter } from './apiRoutes';
import { rootRouter } from './routes';

appRouter.use('/api', singleIdGuard());
appRouter.use(apiRouter);
appRouter.use(rootRouter);

/* ------------- */
/* Error Handlers */
/* ------------- */
if (env.NODE_ENV === 'production') {
	// The Sentry error handler must be before any other error middleware
	appRouter.use(Sentry.Handlers.errorHandler());
}
appRouter.use(errorHandler);
appRouter.use(errorMiddleware);

app.use(appRouter);

/* ------------ */
/* Start Server */
/* ------------ */
const port = env.PORT;
export const startServer = async () => {
	// Pre-warm OIDC discovery (non-fatal — will retry on first auth request)
	const { initOidc } = await import('./kf/oidc.server.js');
	await initOidc().catch((err) => {
		console.warn('[OIDC] Discovery failed at startup (will retry on demand):', err.message);
	});

	await sequelizeSyncPromise;
	return app.listen(
		port,
		// @ts-expect-error
		(err) => {
			if (err) {
				console.error(err);
			}
			console.info(
				`==> Sequelize Max Connections: ${process.env.SEQUELIZE_MAX_CONNECTIONS ? parseInt(process.env.SEQUELIZE_MAX_CONNECTIONS, 10) : 20}`,
			);
			console.info('----\n==> 🌎  API is running on port %s', port);
			console.info('==> 💻  Send requests to http://localhost:%s', port);
		},
	);
};

export { app as __appImmutableListenOnly };
