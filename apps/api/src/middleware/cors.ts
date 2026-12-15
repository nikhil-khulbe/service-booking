import type { RequestHandler } from 'express';

/**
 * Lets listed browser origins call the API. The phone app does not need this (native requests
 * are not subject to CORS); only the web preview and browser tools do, so it is off unless
 * CORS_ORIGINS is set. Never use "*": the API takes bearer tokens.
 */
export function cors(allowedOrigins: string): RequestHandler {
  const allowed = new Set(
    allowedOrigins
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  );
  return (req, res, next) => {
    const origin = req.header('origin');
    if (!origin || !allowed.has(origin)) return next();
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type,Idempotency-Key');
      res.setHeader('Access-Control-Max-Age', '600');
      res.status(204).end();
      return;
    }
    next();
  };
}
