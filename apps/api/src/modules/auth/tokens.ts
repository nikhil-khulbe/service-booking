import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { ROLES } from '@fixo/shared';
import type { Role } from '@fixo/shared';
import type { Env } from '../../config/env';

const secretKey = (env: Env) => new TextEncoder().encode(env.JWT_ACCESS_SECRET);

export function signAccessToken(env: Env, user: { id: string; role: Role }): Promise<string> {
  return new SignJWT({ role: user.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(env.JWT_ACCESS_TTL)
    .sign(secretKey(env));
}

/** Throws if the token is malformed, expired, or signed with another key. */
export async function verifyAccessToken(
  env: Env,
  token: string,
): Promise<{ userId: string; role: Role }> {
  const { payload } = await jwtVerify(token, secretKey(env), { algorithms: ['HS256'] });
  const role = ROLES.find((r) => r === payload.role);
  if (!payload.sub || !role) throw new Error('Malformed token claims');
  return { userId: payload.sub, role };
}

/** Opaque 256-bit random string. Only its hash is stored in the database. */
export const generateRefreshToken = () => randomBytes(32).toString('base64url');

// SHA-256 is enough here (not bcrypt): the token is random, not a guessable password.
export const hashRefreshToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');
