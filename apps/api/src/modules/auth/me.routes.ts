import { Router } from 'express';
import { pushTokenSchema } from '@fixo/shared';
import type { Env } from '../../config/env';
import { Errors } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { authenticate } from '../../middleware/auth';
import { toUserDto } from './auth.service';

export function createMeRouter(env: Env): Router {
  const router = Router();

  router.get('/me', authenticate(env), async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.auth!.userId },
      include: { provider: true },
    });
    // A valid token for a deleted account.
    if (!user) throw Errors.unauthorized();
    res.json({
      user: toUserDto(user),
      provider: user.provider && {
        id: user.provider.id,
        bio: user.provider.bio,
        city: user.provider.city,
        ratingAvg: Number(user.provider.ratingAvg),
        ratingCount: user.provider.ratingCount,
      },
    });
  });

  // One device token belongs to one user at a time: signing in on a shared phone moves it.
  router.post('/me/push-token', authenticate(env), async (req, res) => {
    const { token } = pushTokenSchema.parse(req.body);
    await prisma.pushToken.upsert({
      where: { token },
      create: { token, userId: req.auth!.userId },
      update: { userId: req.auth!.userId },
    });
    res.status(204).end();
  });

  return router;
}
