import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { createFixture } from '../helpers/fixtures';

const app = createApp();
const tag = randomUUID().slice(0, 8);
const category = `Cat-${tag}`;

type Fixture = Awaited<ReturnType<typeof createFixture>>;
let a: Fixture; // provider with the best rating
let b: Fixture; // second provider, same service
let serviceId: string;
let otherServiceId: string;

beforeAll(async () => {
  a = await createFixture();
  b = await createFixture();
  serviceId = a.service.id;
  await prisma.service.update({ where: { id: serviceId }, data: { category, name: 'Alpha' } });
  otherServiceId = b.service.id;
  await prisma.service.update({ where: { id: otherServiceId }, data: { category, name: 'Beta' } });

  // Provider A offers Alpha at 700, provider B offers Alpha at 500 and Beta.
  await prisma.user.update({ where: { id: a.providerUser.id }, data: { name: 'Zed' } });
  await prisma.user.update({ where: { id: b.providerUser.id }, data: { name: 'Amy' } });
  await prisma.provider.update({ where: { id: a.provider.id }, data: { ratingAvg: 4.8, ratingCount: 12 } });
  await prisma.provider.update({ where: { id: b.provider.id }, data: { ratingAvg: 4.1, ratingCount: 3 } });
  await prisma.providerService.createMany({
    data: [
      { providerId: a.provider.id, serviceId, pricePaise: 70000 },
      { providerId: b.provider.id, serviceId, pricePaise: 50000 },
      { providerId: b.provider.id, serviceId: otherServiceId, pricePaise: 60000 },
    ],
  });
});

afterAll(async () => {
  await a.cleanup();
  await b.cleanup();
  await prisma.$disconnect();
});

describe('GET /services', () => {
  it('lists services without needing a login', async () => {
    const res = await request(app).get('/services');

    expect(res.status).toBe(200);
    expect(res.body.services).toContainEqual({
      id: serviceId,
      name: 'Alpha',
      category,
      durationMin: 60,
      basePricePaise: 50000,
    });
  });

  it('filters by category and sorts by name', async () => {
    const res = await request(app).get('/services').query({ category });

    expect(res.status).toBe(200);
    expect(res.body.services.map((s: { name: string }) => s.name)).toEqual(['Alpha', 'Beta']);
  });

  it('returns an empty list for an unknown category', async () => {
    const res = await request(app).get('/services').query({ category: 'Nope' });
    expect(res.body).toEqual({ services: [] });
  });
});

describe('GET /services/:id/providers', () => {
  it('lists providers for that service only, best rated first, with their own price', async () => {
    const res = await request(app).get(`/services/${serviceId}/providers`);

    expect(res.status).toBe(200);
    expect(res.body.service.name).toBe('Alpha');
    expect(res.body.providers).toEqual([
      expect.objectContaining({ id: a.provider.id, name: 'Zed', ratingAvg: 4.8, ratingCount: 12, pricePaise: 70000 }),
      expect.objectContaining({ id: b.provider.id, name: 'Amy', ratingAvg: 4.1, ratingCount: 3, pricePaise: 50000 }),
    ]);
  });

  it('does not list a provider for a service they do not offer', async () => {
    const res = await request(app).get(`/services/${otherServiceId}/providers`);
    expect(res.body.providers.map((p: { id: string }) => p.id)).toEqual([b.provider.id]);
  });

  it('does not leak user details', async () => {
    const res = await request(app).get(`/services/${serviceId}/providers`);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('@test.local');
    expect(text).not.toContain('passwordHash');
  });

  it('returns 404 for an unknown service', async () => {
    const res = await request(app).get(`/services/${randomUUID()}/providers`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns 400 for an id that is not a UUID', async () => {
    const res = await request(app).get('/services/not-a-uuid/providers');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
