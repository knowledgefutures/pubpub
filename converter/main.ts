import { createConverterServer } from './server';

const port = Number(process.env.PORT ?? 8080);
const server = createConverterServer({
	maxConcurrency: Number(process.env.MAX_CONCURRENCY ?? 2),
	accessKeySha256: process.env.CONVERTER_ACCESS_KEY_SHA256 || undefined,
});

server.listen(port, () => console.info(`[converter] listening on ${port}`));

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
