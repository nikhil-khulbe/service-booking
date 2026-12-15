import pino from 'pino';

/**
 * One JSON logger for the whole API. Silent under test unless LOG_LEVEL says otherwise.
 * Secrets never belong in a log line: the Authorization header and cookies are redacted.
 */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-razorpay-signature"]'],
    censor: '[redacted]',
  },
});
