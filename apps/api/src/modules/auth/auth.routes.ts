import { loginSchema, refreshSchema, registerSchema } from '@fixo/shared';
import { Router } from 'express';
import type { Env } from '../../config/env';
import { login, refresh, register } from './auth.service';

export function createAuthRouter(env: Env): Router {
  const router = Router();

  router.post('/register', async (req, res) => {
    res.status(201).json(await register(env, registerSchema.parse(req.body)));
  });

  router.post('/login', async (req, res) => {
    res.json(await login(env, loginSchema.parse(req.body)));
  });

  router.post('/refresh', async (req, res) => {
    res.json(await refresh(env, refreshSchema.parse(req.body).refreshToken));
  });

  return router;
}
