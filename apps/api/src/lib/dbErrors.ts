/**
 * Prisma wraps Postgres errors differently depending on the API used. Raw queries
 * give P2010 and model calls give P2002 for unique violations; either way the
 * original Postgres SQLSTATE sits under meta.driverAdapterError.cause.
 */
interface PgCause {
  originalCode?: string;
  originalMessage?: string;
}

function pgCause(err: unknown): PgCause | undefined {
  const meta = (err as { meta?: { driverAdapterError?: { cause?: PgCause } } } | null)?.meta;
  return meta?.driverAdapterError?.cause;
}

export function pgErrorCode(err: unknown): string | undefined {
  const cause = pgCause(err);
  if (cause?.originalCode) return cause.originalCode;
  return (err as { code?: string } | null)?.code === 'P2002' ? '23505' : undefined;
}

/** 23P01: an exclusion constraint (our `no_overlap`) rejected the row. */
export const isExclusionViolation = (err: unknown, constraint = 'no_overlap') =>
  pgErrorCode(err) === '23P01' && (pgCause(err)?.originalMessage ?? '').includes(constraint);

/** 23505: a unique index rejected the row. `index` narrows it to one index by name. */
export const isUniqueViolation = (err: unknown, index?: string) =>
  pgErrorCode(err) === '23505' &&
  (index === undefined || (pgCause(err)?.originalMessage ?? '').includes(index));
