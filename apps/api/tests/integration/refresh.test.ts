import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { hashRefreshToken } from '../../src/modules/auth/tokens';
import { authTestKit } from '../helpers/auth';

const app = createApp();
const kit = authTestKit(app);

afterAll(async () => {
  await kit.cleanup();
  await prisma.$disconnect();
});

const row = (token: string) =>
  prisma.refreshToken.findUniqueOrThrow({ where: { tokenHash: hashRefreshToken(token) } });

describe('refresh-token rotation', () => {
  it('stores only a hash of the token', async () => {
    const s = await kit.signUp('hash');
    const stored = await row(s.refreshToken);

    expect(stored.tokenHash).not.toBe(s.refreshToken);
    expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('issues a new pair and revokes the old token', async () => {
    const s = await kit.signUp('rotate');
    const res = await kit.refresh(s.refreshToken);

    expect(res.status).toBe(200);
    expect(res.body.refreshToken).not.toBe(s.refreshToken);
    expect(res.body.user.id).toBe(s.user.id);

    const me = await request(app).get('/me').set('Authorization', `Bearer ${res.body.accessToken}`);
    expect(me.status).toBe(200);

    const oldRow = await row(s.refreshToken);
    const newRow = await row(res.body.refreshToken);
    expect(oldRow.revokedAt).not.toBeNull();
    expect(oldRow.replacedById).toBe(newRow.id);
    expect(newRow.familyId).toBe(oldRow.familyId);
    expect(newRow.revokedAt).toBeNull();
  });

  it('keeps working down a chain of rotations', async () => {
    let token = (await kit.signUp('chain')).refreshToken;
    for (let i = 0; i < 3; i++) {
      const res = await kit.refresh(token);
      expect(res.status).toBe(200);
      token = res.body.refreshToken;
    }
  });

  it('on reuse of a revoked token, rejects it and revokes the whole family', async () => {
    const s = await kit.signUp('reuse');
    const second = (await kit.refresh(s.refreshToken)).body.refreshToken as string;

    const replay = await kit.refresh(s.refreshToken); // the attacker (or a stale client)
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('UNAUTHORIZED');

    // The legitimate newest token is dead too.
    expect((await kit.refresh(second)).status).toBe(401);
    expect((await row(second)).revokedAt).not.toBeNull();
  });

  it('does not touch other sessions when one family is revoked', async () => {
    const a = await kit.signUp('twosessions');
    const { email } = await prisma.user.findUniqueOrThrow({ where: { id: a.user.id } });
    const login = await request(app).post('/auth/login').send({ email, password: 'correct-horse-9' });
    expect(login.status).toBe(200);

    await kit.refresh(a.refreshToken);
    await kit.refresh(a.refreshToken); // reuse: kills session A only

    expect((await kit.refresh(login.body.refreshToken)).status).toBe(200);
  });

  it('lets only one of two parallel refreshes with the same token succeed', async () => {
    const s = await kit.signUp('parallel');
    const results = await Promise.all([kit.refresh(s.refreshToken), kit.refresh(s.refreshToken)]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    const winner = results.find((r) => r.status === 200)!;
    const family = await prisma.refreshToken.findMany({
      where: { familyId: (await row(s.refreshToken)).familyId },
    });
    // Reuse detection fired, so no token in the family is still usable.
    expect(family.length).toBe(2);
    expect(family.every((t) => t.revokedAt !== null)).toBe(true);
    expect((await kit.refresh(winner.body.refreshToken)).status).toBe(401);
  });

  it('rejects an expired token', async () => {
    const s = await kit.signUp('expired');
    await prisma.refreshToken.update({
      where: { tokenHash: hashRefreshToken(s.refreshToken) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await kit.refresh(s.refreshToken);
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/expired/i);
  });

  it('rejects an unknown token and a missing one', async () => {
    expect((await kit.refresh('not-a-real-token')).status).toBe(401);

    const res = await request(app).post('/auth/refresh').send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
