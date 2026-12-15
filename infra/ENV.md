# Environment Variables

All environment variables used by PubPub, with types, defaults, and descriptions.

> Auto-generated from `server/env.ts` — do not edit manually.
> Run `npx tsx tools/generateEnvDocs.ts` to regenerate.

| Variable | Type | Required | Default | Description |
|----------|------|----------|---------|-------------|
| `NODE_ENV` | `"production"` \| `"development"` \| `"test"` | No | development | Node environment |
| `PORT` | number | No | 9876 | HTTP server port |
| `APP_COMMIT` | string | No | — | Git commit hash for this deployed build |
| `PUBPUB_PRODUCTION` | boolean | No | `false` | Treat this instance as the production PubPub deployment |
| `IS_DUQDUQ` | boolean | No | `false` | Treat this instance as the DuqDuq staging deployment |
| `IS_QUBQUB` | boolean | No | `false` | Treat this instance as the QubQub deployment |
| `PUBPUB_LOCAL_COMMUNITY` | string | No | — | Slug of the community to proxy in local dev (e.g. "stanford-jblp") |
| `FORCE_BASE_PUBPUB` | boolean | No | `false` | Force the base PubPub site in development/QubQub mode |
| `PUBPUB_READ_ONLY` | boolean | No | `false` | Enable read-only mode, disabling all mutations |
| `IMPORT_EXPORT_PAUSED` | boolean | No | `false` | Pause document import and export: the UI shows a notice, their routes answer 503, and the worker refuses their tasks |
| `DISABLE_SSL_REDIRECT` | boolean | No | `false` | Disable automatic HTTP → HTTPS redirect |
| `DATABASE_URL` | string | **Yes** | — | Primary PostgreSQL connection URL |
| `SEQUELIZE_MAX_CONNECTIONS` | number | No | — | Max DB pool connections (default: 20 for server, 5 for workers) |
| `SEQUELIZE_IDLE_TIMEOUT` | number | No | — | DB pool idle timeout in ms (default: 60000) |
| `SEQUELIZE_ACQUIRE_TIMEOUT` | number | No | — | DB pool acquire timeout in ms (default: 10000) |
| `SEQUELIZE_MAX_USES` | number | No | — | Max times a DB connection may be reused (default: Infinity) |
| `REQUEST_TIMEOUT_MS` | number | No | 30000 | Request abort timeout in ms |
| `JWT_SIGNING_SECRET` | string | **Yes** | — | Secret used to sign JWT tokens |
| `FIREBASE_SERVICE_ACCOUNT_BASE64` | string | **Yes** | — | Base64-encoded Firebase service-account JSON |
| `FIREBASE_TEST_DB_URL` | string | No | — | Firebase Realtime Database URL for test env |
| `AWS_ACCESS_KEY_ID` | string | **Yes** | — | AWS access key for S3 uploads |
| `AWS_SECRET_ACCESS_KEY` | string | **Yes** | — | AWS secret key for S3 uploads |
| `PRIVATE_EXPORTS_BUCKET` | string | No | — | Private S3 bucket (us-east-1) for account and community exports |
| `AWS_BACKUP_ACCESS_KEY_ID` | string | No | — | AWS access key for backup operations |
| `AWS_BACKUP_SECRET_ACCESS_KEY` | string | No | — | AWS secret key for backup operations |
| `AWS_ARCHIVE_ACCESS_KEY_ID` | string | No | — | AWS access key for archive storage |
| `AWS_ARCHIVE_SECRET_ACCESS_KEY` | string | No | — | AWS secret key for archive storage |
| `S3_BACKUP_ENDPOINT` | string | No | — | S3-compatible endpoint for backups |
| `S3_BACKUP_ACCESS_KEY` | string | No | — | S3 backup access key (if different from AWS) |
| `S3_BACKUP_SECRET_KEY` | string | No | — | S3 backup secret key (if different from AWS) |
| `S3_BACKUP_BUCKET` | string | No | — | S3 bucket name for backups |
| `S3_BACKUP_KEY_PREFIX` | string | No | pg-backups | Key prefix for backup objects |
| `SMTP_HOST` | string | **Yes** | — | SMTP server hostname (e.g. email-smtp.us-east-1.amazonaws.com) |
| `SMTP_PORT` | number | No | 587 | SMTP server port (587 for STARTTLS, 465 for TLS) |
| `SMTP_USER` | string | **Yes** | — | SMTP authentication username |
| `SMTP_PASS` | string | **Yes** | — | SMTP authentication password |
| `MAILCHIMP_API_KEY` | string | No | — | Mailchimp API key for mailing lists |
| `ALTCHA_HMAC_KEY` | string | **Yes** | — | HMAC key for ALTCHA proof-of-work captcha |
| `BYPASS_CAPTCHA` | boolean | No | `false` | Bypass captcha checks (dev/test only) |
| `AES_ENCRYPTION_KEY` | string | **Yes** | — | AES-256 key for encrypting deposit credentials |
| `DOI_LOGIN_ID` | string | **Yes** | — | CrossRef DOI deposit login ID |
| `DOI_LOGIN_PASSWORD` | string | **Yes** | — | CrossRef DOI deposit login password |
| `DOI_SUBMISSION_URL` | string | **Yes** | — | CrossRef DOI deposit endpoint URL |
| `DATACITE_DEPOSIT_URL` | string | **Yes** | — | DataCite DOI deposit endpoint URL |
| `CLOUDAMQP_URL` | string | **Yes** | — | CloudAMQP (RabbitMQ) connection URL |
| `CONVERTER_URL` | string | No | — | Document converter URL. Defaults to http://convgate:8080 in production; unset elsewhere, it runs in-process |
| `CONVERTER_ACCESS_KEY` | string | No | — | Key the app and worker send to the converter, which is given only its SHA-256 |
| `ZOTERO_CLIENT_KEY` | string | **Yes** | — | Zotero OAuth1 consumer key |
| `ZOTERO_CLIENT_SECRET` | string | **Yes** | — | Zotero OAuth1 consumer secret |
| `FASTLY_SERVICE_ID` | string | **Yes** | — | Fastly service ID |
| `FASTLY_PURGE_TOKEN` | string | **Yes** | — | Fastly purge token |
| `SLACK_WEBHOOK_URL` | string | **Yes** | — | Slack incoming webhook URL for notifications |
| `SENTRY_AUTH_TOKEN` | string | No | — | Sentry auth token (build-time only) |
| `SENTRY_ORG` | string | **Yes** | — | Sentry organization slug |
| `KF_WHISTLE_URL` | string | No | — | Whistle, from the KF console (kf/whistle@1): server errors go there instead of Sentry |
| `CLOUDFLARE_ANALYTICS_API_TOKEN` | string | No | — | Analytics token with read permissions fo Cloudflare GraphQL |
| `CLOUDFLARE_ZONE_TAG` | string | No | — | Zone ID of the domain used |
| `CLOUDFLARE_CUSTOM_HOSTNAME_API_TOKEN` | string | No | — | Cloudflare API token with SSL & Hostnames:Edit permission |
| `CLOUDFLARE_CACHE_PURGE_API_TOKEN` | string | No | — | Cloudflare API token with Zone > Cache Purge > Purge on the pubpub.org zone |
| `CLOUDFRONT_ASSETS_DISTRIBUTION_ID` | string | No | — | CloudFront distribution in front of the assets bucket |
| `BLOCKLIST_IP_ADDRESSES` | string | No | — | Comma-separated list of IP addresses to block |
| `LARGE_COMMUNITY_SLUGS` | string | No | — | Comma-separated list of large community slugs for optimized queries |
| `NEW_ACCOUNT_LINK_COMMENT_WINDOW_MINUTES` | number | No | — | Minutes after account creation during which link-comments are flagged |
| `EXTRA_SUSPICIOUS_KEYWORDS` | string | No | — | Comma-separated extra keywords to flag uploads as suspicious |
| `UNDERLAY_API_BASE_URL` | string | No | — | Base URL for the Underlay API (defaults to https://underlay.org/api) |
| `BACKUPS_SECRET` | string | No | — | GPG passphrase for encrypting backups |
| `DEBUG_LOG` | string | No | — | Enable verbose debug logging |
| `WORKER` | boolean | No | `false` | Set to true when running as a standalone worker process |
| `WORKER_MAX_OLD_SPACE_MB` | number | No | — | Heap ceiling (MB) for each worker thread. Unset means Node derives it from host memory, which makes OOM behaviour differ between machines. Set it to make failures reproducible. |
| `DEFAULT_QUEUE_TASK_PRIORITY` | number | No | — | Default priority for worker queue tasks |
| `PUBPUB_LOCAL_TASK_QUEUE` | string | No | — | Custom task queue name for local development |
| `CONTENT_SEARCH_TERMS` | string | No | — | JSON array of search terms for the "By Content" tab. Each element is a string or [name, ...aliases] |
| `SESSION_SECRET` | string | **Yes** | — | Secret for signing session cookies |
| `SESSION_ENCRYPTION_KEY` | string | No | — | AES-256 key for the encrypted OIDC state, session-set and stored refresh tokens. Generate with `openssl rand -base64 32`. Unset falls back to a key derived from OIDC_CLIENT_SECRET |
| `INTEGRATION_TESTING` | boolean | No | `false` | Signals that integration tests are running |
| `TEST_FASTLY_PURGE` | boolean | No | `false` | Enable Fastly purge calls during tests |
| `USE_LOCAL_DB` | boolean | No | `false` | Force use of local PostgreSQL in development |

## Required Variables Checklist

These must be set for the server to start:

- [ ] `DATABASE_URL` — Primary PostgreSQL connection URL
- [ ] `JWT_SIGNING_SECRET` — Secret used to sign JWT tokens
- [ ] `FIREBASE_SERVICE_ACCOUNT_BASE64` — Base64-encoded Firebase service-account JSON
- [ ] `AWS_ACCESS_KEY_ID` — AWS access key for S3 uploads
- [ ] `AWS_SECRET_ACCESS_KEY` — AWS secret key for S3 uploads
- [ ] `SMTP_HOST` — SMTP server hostname (e.g. email-smtp.us-east-1.amazonaws.com)
- [ ] `SMTP_USER` — SMTP authentication username
- [ ] `SMTP_PASS` — SMTP authentication password
- [ ] `ALTCHA_HMAC_KEY` — HMAC key for ALTCHA proof-of-work captcha
- [ ] `AES_ENCRYPTION_KEY` — AES-256 key for encrypting deposit credentials
- [ ] `DOI_LOGIN_ID` — CrossRef DOI deposit login ID
- [ ] `DOI_LOGIN_PASSWORD` — CrossRef DOI deposit login password
- [ ] `DOI_SUBMISSION_URL` — CrossRef DOI deposit endpoint URL
- [ ] `DATACITE_DEPOSIT_URL` — DataCite DOI deposit endpoint URL
- [ ] `CLOUDAMQP_URL` — CloudAMQP (RabbitMQ) connection URL
- [ ] `ZOTERO_CLIENT_KEY` — Zotero OAuth1 consumer key
- [ ] `ZOTERO_CLIENT_SECRET` — Zotero OAuth1 consumer secret
- [ ] `FASTLY_SERVICE_ID` — Fastly service ID
- [ ] `FASTLY_PURGE_TOKEN` — Fastly purge token
- [ ] `SLACK_WEBHOOK_URL` — Slack incoming webhook URL for notifications
- [ ] `SENTRY_ORG` — Sentry organization slug
- [ ] `SESSION_SECRET` — Secret for signing session cookies

## Deploy-only

Read by the proxy or by `infra/stack.yml`, never by the app:

- `ORIGIN_AUTH_SECRET` — Value the proxy requires in the X-Pubpub-Origin-Auth header; while unset it refuses every request but local ones
- `WORKER_REPLICAS` — Number of worker replicas (default: 2)
- `POSTGRES_PASSWORD` — Password the db service sets up appuser with on an empty volume; keep it equal to the one in DATABASE_URL
- `RABBITMQ_DEFAULT_PASS` — Password the rabbitmq service sets up appuser with on an empty volume; keep it equal to the one in CLOUDAMQP_URL
