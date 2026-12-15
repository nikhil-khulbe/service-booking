import type { ErrorRequestHandler, RequestHandler } from 'express';
import { z, ZodError } from 'zod';
import type { ApiErrorBody } from '@fixo/shared';
import { AppError, Errors } from '../lib/errors';
import { logger } from '../lib/logger';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(Errors.notFound('Route not found'));
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    const e = Errors.validation(z.flattenError(err));
    res.status(e.status).json(body(e));
    return;
  }
  if (err instanceof AppError) {
    res.status(err.status).json(body(err));
    return;
  }
  // Malformed JSON from body-parser
  if (err && typeof err === 'object' && (err as { type?: string }).type === 'entity.parse.failed') {
    const e = Errors.validation({ reason: 'Malformed JSON' });
    res.status(e.status).json(body(e));
    return;
  }
  logger.error({ err }, 'unhandled error');
  const payload: ApiErrorBody = {
    error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' },
  };
  res.status(500).json(payload);
};

function body(e: AppError): ApiErrorBody {
  return {
    error: {
      code: e.code,
      message: e.message,
      ...(e.details !== undefined ? { details: e.details } : {}),
    },
  };
}
