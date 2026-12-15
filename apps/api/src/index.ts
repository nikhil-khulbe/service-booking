import 'dotenv/config'; // must stay first: later imports read process.env
import { createApp } from './app';
import { loadEnv } from './config/env';
import { logger } from './lib/logger';
import { startSweeper } from './jobs/sweeper';

const env = loadEnv();
const app = createApp(env);

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'API listening');
});
const sweeper = startSweeper((message, err) => (err ? logger.error({ err }, message) : logger.info(message)));

function shutdown() {
  sweeper.stop();
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
