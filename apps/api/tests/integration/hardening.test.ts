import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { buildOpenApi } from '../../src/docs/openapi';
import { prisma } from '../../src/lib/prisma';

afterAll(() => prisma.$disconnect());

describe('rate limiting on /auth', () => {
  const limited = createApp({ ...loadEnv(), AUTH_RATE_LIMIT_MAX: 3 });
  const login = (app: typeof limited) =>
    request(app).post('/auth/login').send({ email: 'nobody@rate.test.local', password: 'wrong-password' });

  it('answers 429 RATE_LIMITED, in the normal error shape, once the budget is spent', async () => {
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await login(limited)).status);
    expect(statuses).toEqual([401, 401, 401, 429, 429]);

    const res = await login(limited);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(res.headers['ratelimit']).toBeDefined();
  });

  it('shares the budget between login, register and refresh', async () => {
    const app = createApp({ ...loadEnv(), AUTH_RATE_LIMIT_MAX: 2 });
    await request(app).post('/auth/refresh').send({ refreshToken: 'x'.repeat(40) });
    await request(app).post('/auth/register').send({});
    expect((await login(app)).status).toBe(429);
  });

  it('leaves the rest of the API alone', async () => {
    for (let i = 0; i < 6; i++) expect((await request(limited).get('/services')).status).toBe(200);
  });

  it('counts each client separately when behind a trusted proxy', async () => {
    const app = createApp({ ...loadEnv(), AUTH_RATE_LIMIT_MAX: 1, TRUST_PROXY: 1 });
    const from = (ip: string) =>
      request(app).post('/auth/login').set('X-Forwarded-For', ip).send({ email: 'a@rate.test.local', password: 'wrong-password' });
    expect((await from('203.0.113.1')).status).toBe(401);
    expect((await from('203.0.113.1')).status).toBe(429);
    expect((await from('203.0.113.2')).status).toBe(401);
  });
});

describe('security headers', () => {
  const app = createApp(loadEnv());

  it('sets helmet defaults and hides the framework', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('keeps the strict policy on API responses', async () => {
    const res = await request(app).get('/services');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).not.toContain('unpkg');
  });
});

describe('API docs', () => {
  const app = createApp(loadEnv());

  it('serves Swagger UI at /docs with a policy that lets it load', async () => {
    const res = await request(app).get('/docs');
    expect(res.status).toBe(200);
    expect(res.type).toBe('text/html');
    expect(res.text).toContain('/openapi.json');
    expect(res.headers['content-security-policy']).toContain('https://unpkg.com');
  });

  it('serves a valid-looking OpenAPI document', async () => {
    const res = await request(app).get('/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\./);
    // Request bodies come from the real zod schemas.
    const register = res.body.paths['/auth/register'].post.requestBody.content['application/json'].schema;
    expect(register.properties.email).toBeDefined();
    expect(register.required).toContain('password');
  });

  it('documents every endpoint in the plan', async () => {
    const paths = buildOpenApi().paths as Record<string, Record<string, unknown>>;
    const expected: [string, string][] = [
      ['/auth/register', 'post'], ['/auth/login', 'post'], ['/auth/refresh', 'post'], ['/me', 'get'],
      ['/services', 'get'], ['/services/{id}/providers', 'get'], ['/providers/{id}/slots', 'get'],
      ['/bookings', 'post'], ['/bookings', 'get'], ['/bookings/{id}', 'get'],
      ['/bookings/{id}/cancel', 'post'], ['/bookings/{id}/complete', 'post'], ['/bookings/{id}/review', 'post'],
      ['/payments/verify', 'post'], ['/payments/webhook', 'post'],
      ['/provider/availability', 'get'], ['/provider/availability', 'put'],
      ['/me/push-token', 'post'], ['/health', 'get'],
    ];
    for (const [path, method] of expected) expect(paths[path]?.[method], `${method} ${path}`).toBeDefined();
  });

  it('only documents routes that exist (guards against the docs drifting)', async () => {
    const paths = buildOpenApi().paths as Record<string, Record<string, unknown>>;
    for (const [path, methods] of Object.entries(paths)) {
      for (const method of Object.keys(methods)) {
        const url = path.replace('{id}', '00000000-0000-0000-0000-000000000000');
        const res = await request(app)[method as 'get' | 'post' | 'put'](url);
        expect(res.body?.error?.message, `${method} ${path}`).not.toBe('Route not found');
      }
    }
  });
});

describe('CORS (only for listed origins)', () => {
  const app = createApp({ ...loadEnv(), CORS_ORIGINS: 'http://localhost:8081, http://127.0.0.1:8081' });

  it('answers the preflight for a listed origin', async () => {
    const res = await request(app).options('/bookings').set('Origin', 'http://localhost:8081').set('Access-Control-Request-Method', 'POST');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:8081');
    expect(res.headers['access-control-allow-headers']).toContain('Idempotency-Key');
    expect(res.headers['vary']).toContain('Origin');
  });

  it('adds the header to real responses for a listed origin', async () => {
    const res = await request(app).get('/services').set('Origin', 'http://127.0.0.1:8081');
    expect(res.headers['access-control-allow-origin']).toBe('http://127.0.0.1:8081');
  });

  it('says nothing to other origins, and nothing at all when not configured', async () => {
    expect((await request(app).get('/services').set('Origin', 'https://evil.example')).headers['access-control-allow-origin']).toBeUndefined();
    const off = createApp(loadEnv());
    expect((await request(off).get('/services').set('Origin', 'http://localhost:8081')).headers['access-control-allow-origin']).toBeUndefined();
  });
});
