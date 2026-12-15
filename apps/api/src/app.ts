import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Express } from 'express';
import { loadEnv } from './config/env';
import type { Env } from './config/env';
import { createDocsRouter } from './docs/docs.routes';
import { Errors } from './lib/errors';
import { logger } from './lib/logger';
import { createExpoPushSender } from './lib/push';
import type { PushSender } from './lib/push';
import { createRazorpayGateway } from './lib/razorpay';
import type { PaymentGateway } from './lib/razorpay';
import { cors } from './middleware/cors';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { createBookingsRouter } from './modules/bookings/bookings.routes';
import { createCatalogRouter } from './modules/catalog/catalog.routes';
import { createProviderRouter } from './modules/provider/provider.routes';
import { createPaymentsRouter } from './modules/payments/payments.routes';
import { createWebhookRouter } from './modules/payments/webhook.routes';
import { createSlotsRouter } from './modules/slots/slots.routes';
import { createAuthRouter } from './modules/auth/auth.routes';
import { createMeRouter } from './modules/auth/me.routes';
import { healthRouter } from './modules/health/health.routes';

export interface AppOptions {
  /** Clock override for tests. */
  now?: () => Date;
  /** Razorpay client override for tests. */
  gateway?: PaymentGateway;
  /** Expo push client override for tests. */
  push?: PushSender;
}

export function createApp(env: Env = loadEnv(), options: AppOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  // Behind Render's proxy the client IP is in X-Forwarded-For; without this every user shares one rate limit.
  if (env.TRUST_PROXY > 0) app.set('trust proxy', env.TRUST_PROXY);
  app.use(helmet());
  app.use(cors(env.CORS_ORIGINS));
  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url === '/health' },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
    }),
  );

  const gateway = options.gateway ?? createRazorpayGateway(env);
  const push = options.push ?? createExpoPushSender();

  // The webhook needs the exact raw bytes for its signature, so it comes BEFORE express.json().
  app.use(createWebhookRouter(env, gateway, push));
  app.use(express.json({ limit: '100kb' }));

  app.use(healthRouter);
  app.use(createDocsRouter());
  // Slows password guessing and token abuse: login, register and refresh share one budget per IP.
  const authLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(Errors.rateLimited()),
  });
  app.use('/auth', authLimiter, createAuthRouter(env));
  app.use(createMeRouter(env));
  app.use(createCatalogRouter());
  app.use(createSlotsRouter(options));
  app.use(createBookingsRouter(env, { ...options, gateway, push }));
  app.use(createPaymentsRouter(env));
  app.use(createProviderRouter(env));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
