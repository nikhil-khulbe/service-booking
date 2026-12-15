import express from 'express';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { authenticate, requireRole } from '../../src/middleware/auth';
import { errorHandler } from '../../src/middleware/errorHandler';
import { authTestKit } from '../helpers/auth';

const env = loadEnv();
const app = createApp(env);
const kit = authTestKit(app);

afterAll(async () => {
  await kit.cleanup();
  await prisma.$disconnect();
});

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const sign = (claims: { sub: string; role: string }, secret: string, exp: string | number) =>
  new SignJWT({ role: claims.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(new TextEncoder().encode(secret));

describe('GET /me', () => {
  it('returns the customer for a valid token', async () => {
    const s = await kit.signUp('mecust');
    const res = await request(app).get('/me').set(bearer(s.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: s.user.id, role: 'CUSTOMER' });
    expect(res.body.provider).toBeNull();
  });

  it('includes provider details for a provider', async () => {
    const s = await kit.signUp('meprov', 'PROVIDER');
    const res = await request(app).get('/me').set(bearer(s.accessToken));

    expect(res.body.provider).toMatchObject({ city: 'Bengaluru', ratingCount: 0 });
  });

  it.each([
    ['no header', {}],
    ['a non-bearer scheme', { Authorization: 'Basic abc' }],
    ['garbage', { Authorization: 'Bearer not.a.jwt' }],
  ])('returns 401 for %s', async (_label, headers) => {
    const res = await request(app).get('/me').set(headers);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 401 for an expired token', async () => {
    const s = await kit.signUp('meexp');
    const old = await sign({ sub: s.user.id, role: 'CUSTOMER' }, env.JWT_ACCESS_SECRET, Math.floor(Date.now() / 1000) - 60);
    expect((await request(app).get('/me').set(bearer(old))).status).toBe(401);
  });

  it('returns 401 for a token signed with another secret', async () => {
    const s = await kit.signUp('mesecret');
    const forged = await sign({ sub: s.user.id, role: 'PROVIDER' }, 'some-other-secret-0123456789abc', '15m');
    expect((await request(app).get('/me').set(bearer(forged))).status).toBe(401);
  });

  it('returns 401 for a valid token whose user was deleted', async () => {
    const s = await kit.signUp('medeleted');
    await prisma.user.delete({ where: { id: s.user.id } });
    expect((await request(app).get('/me').set(bearer(s.accessToken))).status).toBe(401);
  });
});

describe('requireRole', () => {
  // A throwaway app: the real provider routes arrive in week 4.
  const probe = express();
  probe.get('/provider-only', authenticate(env), requireRole('PROVIDER'), (req, res) => {
    res.json({ userId: req.auth!.userId });
  });
  probe.use(errorHandler);

  it('lets a provider through', async () => {
    const s = await kit.signUp('rolprov', 'PROVIDER');
    const res = await request(probe).get('/provider-only').set(bearer(s.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.userId).toBe(s.user.id);
  });

  it('returns 403 FORBIDDEN for a customer', async () => {
    const s = await kit.signUp('rolcust');
    const res = await request(probe).get('/provider-only').set(bearer(s.accessToken));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('returns 401 without a token', async () => {
    expect((await request(probe).get('/provider-only')).status).toBe(401);
  });
});
