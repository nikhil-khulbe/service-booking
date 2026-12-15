import { randomUUID } from 'node:crypto';
import type { AuthResponse, UserDto, loginSchema, registerSchema } from '@fixo/shared';
import type { z } from 'zod';
import type { Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { Errors } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { hashPassword, verifyPassword } from './password';
import { generateRefreshToken, hashRefreshToken, signAccessToken } from './tokens';

// Compared against when the email is unknown, so both failures take as long.
const dummyHash = hashPassword('no-such-user');

export function toUserDto(u: UserDto): UserDto {
  return { id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role };
}

const refreshExpiry = (env: Env) =>
  new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

/** Starts a new login session: a fresh refresh-token family plus an access token. */
async function startSession(
  env: Env,
  user: UserDto & { id: string },
): Promise<AuthResponse> {
  const refreshToken = generateRefreshToken();
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      familyId: randomUUID(),
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: refreshExpiry(env),
    },
  });
  return { user: toUserDto(user), accessToken: await signAccessToken(env, user), refreshToken };
}

export async function register(
  env: Env,
  input: z.output<typeof registerSchema>,
): Promise<AuthResponse> {
  const passwordHash = await hashPassword(input.password);
  let user;
  try {
    // Nested create: the user and the provider row are written atomically.
    user = await prisma.user.create({
      data: {
        name: input.name,
        email: input.email,
        phone: input.phone ?? null,
        passwordHash,
        role: input.role,
        ...(input.role === 'PROVIDER'
          ? { provider: { create: { city: input.city!, bio: input.bio ?? '' } } }
          : {}),
      },
    });
  } catch (err) {
    // The unique index decides, so two parallel registrations cannot both win.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw Errors.emailTaken();
    }
    throw err;
  }
  return startSession(env, user);
}

export async function login(
  env: Env,
  input: z.output<typeof loginSchema>,
): Promise<AuthResponse> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  const ok = await verifyPassword(input.password, user?.passwordHash ?? (await dummyHash));
  if (!user || !ok) throw Errors.unauthorized('Wrong email or password');
  return startSession(env, user);
}

/**
 * Rotates a refresh token: the presented token is revoked and replaced by a new
 * one in the same family. Presenting an already-revoked token means it leaked
 * (or the client raced itself), so the whole family is revoked.
 */
export async function refresh(env: Env, presented: string): Promise<AuthResponse> {
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(presented) },
    include: { user: true },
  });
  if (!existing) throw Errors.unauthorized('Invalid refresh token');

  if (existing.revokedAt) {
    await revokeFamily(existing.familyId);
    throw Errors.unauthorized('Refresh token was already used');
  }
  if (existing.expiresAt <= new Date()) throw Errors.unauthorized('Refresh token expired');

  const refreshToken = generateRefreshToken();
  const newId = randomUUID();
  const rotated = await prisma.$transaction(async (tx) => {
    // Atomic claim: of two parallel refreshes with one token, only one updates a row.
    const claimed = await tx.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: new Date(), replacedById: newId },
    });
    if (claimed.count === 0) return false;
    await tx.refreshToken.create({
      data: {
        id: newId,
        userId: existing.userId,
        familyId: existing.familyId,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt: refreshExpiry(env),
      },
    });
    return true;
  });
  if (!rotated) {
    await revokeFamily(existing.familyId);
    throw Errors.unauthorized('Refresh token was already used');
  }

  return {
    user: toUserDto(existing.user),
    accessToken: await signAccessToken(env, existing.user),
    refreshToken,
  };
}

function revokeFamily(familyId: string) {
  return prisma.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
