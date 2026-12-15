import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { prisma } from '../../src/lib/prisma';

/** Registers a user through the API. Emails are tagged so cleanup can find them. */
export function authTestKit(app: Express) {
  const tag = randomUUID().slice(0, 8);
  const suffix = `-${tag}@session.test.local`;

  async function signUp(name: string, role: 'CUSTOMER' | 'PROVIDER' = 'CUSTOMER') {
    const res = await request(app)
      .post('/auth/register')
      .send({ name, email: `${name}${suffix}`, password: 'correct-horse-9', role, city: 'Bengaluru' });
    if (res.status !== 201) throw new Error(`register failed: ${JSON.stringify(res.body)}`);
    return res.body as {
      user: { id: string; role: string };
      accessToken: string;
      refreshToken: string;
    };
  }

  const refresh = (refreshToken: string) => request(app).post('/auth/refresh').send({ refreshToken });

  async function cleanup() {
    await prisma.user.deleteMany({ where: { email: { endsWith: suffix } } });
  }

  return { signUp, refresh, cleanup };
}
