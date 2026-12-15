import { randomUUID } from 'node:crypto';
import { jwtVerify } from 'jose';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/lib/prisma';

const app = createApp();
const tag = randomUUID().slice(0, 8);
const emailFor = (name: string) => `${name}-${tag}@auth.test.local`;
const password = 'correct-horse-9';

const register = (body: object) => request(app).post('/auth/register').send(body);
const login = (body: object) => request(app).post('/auth/login').send(body);

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { endsWith: `-${tag}@auth.test.local` } } });
  await prisma.$disconnect();
});

describe('POST /auth/register', () => {
  it('creates a customer and returns a signed access token', async () => {
    const res = await register({ name: 'Asha', email: emailFor('asha'), password });

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: emailFor('asha'), role: 'CUSTOMER' });
    expect(res.body.user).not.toHaveProperty('passwordHash');

    const secret = new TextEncoder().encode(process.env.JWT_ACCESS_SECRET);
    const { payload } = await jwtVerify(res.body.accessToken, secret);
    expect(payload.sub).toBe(res.body.user.id);
    expect(payload.role).toBe('CUSTOMER');
    expect(payload.exp! - payload.iat!).toBe(15 * 60);
  });

  it('stores a bcrypt hash, not the password', async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: emailFor('asha') } });
    expect(user.passwordHash).toMatch(/^\$2[aby]\$12\$/);
  });

  it('creates the providers row for a PROVIDER', async () => {
    const res = await register({
      name: 'Ravi',
      email: emailFor('ravi'),
      password,
      role: 'PROVIDER',
      city: 'Bengaluru',
    });

    expect(res.status).toBe(201);
    const provider = await prisma.provider.findUnique({ where: { userId: res.body.user.id } });
    expect(provider?.city).toBe('Bengaluru');
  });

  it('returns 409 for a duplicate email, ignoring case and spaces', async () => {
    const res = await register({
      name: 'Again',
      email: `  ${emailFor('asha').toUpperCase()} `,
      password,
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('lets only one of two parallel registrations win', async () => {
    const body = { name: 'Twin', email: emailFor('twin'), password };
    const results = await Promise.all([register(body), register(body)]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it.each([
    ['a bad email', { name: 'X', email: 'nope', password }, 'email'],
    ['a short password', { name: 'X', email: emailFor('x'), password: 'short' }, 'password'],
    ['a password over 72 bytes', { name: 'X', email: emailFor('x'), password: 'é'.repeat(37) }, 'password'],
    ['a provider without a city', { name: 'X', email: emailFor('x'), password, role: 'PROVIDER' }, 'city'],
    ['an unknown role', { name: 'X', email: emailFor('x'), password, role: 'ADMIN' }, 'role'],
  ])('rejects %s with VALIDATION_ERROR', async (_label, body, field) => {
    const res = await register(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.fieldErrors).toHaveProperty(field);
  });

  it('rejects a request with no body', async () => {
    const res = await request(app).post('/auth/register');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST /auth/login', () => {
  it('logs in with the right password', async () => {
    const res = await login({ email: emailFor('asha').toUpperCase(), password });

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(emailFor('asha'));
    expect(res.body.accessToken).toEqual(expect.any(String));
  });

  it('gives the same 401 for a wrong password and an unknown email', async () => {
    const wrong = await login({ email: emailFor('asha'), password: 'wrong-password' });
    const unknown = await login({ email: emailFor('ghost'), password });

    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it('rejects a missing password with VALIDATION_ERROR', async () => {
    const res = await login({ email: emailFor('asha') });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
