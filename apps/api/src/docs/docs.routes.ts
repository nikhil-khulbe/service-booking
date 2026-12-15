import { Router } from 'express';
import { buildOpenApi, DOCS_HTML } from './openapi';

/** Swagger UI needs a looser Content-Security-Policy than the API itself, so only this page gets one. */
const DOCS_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://unpkg.com",
  "style-src 'self' 'unsafe-inline' https://unpkg.com",
  "img-src 'self' data: https:",
  "connect-src 'self'",
].join('; ');

export function createDocsRouter(): Router {
  const router = Router();
  const spec = buildOpenApi();
  router.get('/openapi.json', (_req, res) => res.json(spec));
  router.get('/docs', (_req, res) => {
    res.setHeader('Content-Security-Policy', DOCS_CSP);
    res.type('html').send(DOCS_HTML);
  });
  return router;
}
