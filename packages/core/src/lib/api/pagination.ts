import type { NextRequest } from 'next/server';

/** Largest page size any list endpoint serves. */
export const MAX_PAGE_SIZE = 100;

/** Rows per page of a dashboard list when the entity config sets no `ui.dashboard.pageSize`. */
export const DEFAULT_LIST_PAGE_SIZE = 10;

/** The page size of an entity's dashboard list: its config's `ui.dashboard.pageSize` within 1..MAX_PAGE_SIZE, else the default. */
export function listPageSize(configured?: number): number {
  return Number.isInteger(configured) ? Math.min(MAX_PAGE_SIZE, Math.max(1, configured as number)) : DEFAULT_LIST_PAGE_SIZE;
}

/**
 * Parsea y valida parámetros de paginación.
 * A value that is not a number falls back to the default; the page is at least 1 and the limit is clamped to 1..maxLimit.
 */
export function parsePaginationParams(request: Pick<NextRequest, 'url'>, defaultLimit: number = 10, maxLimit: number = MAX_PAGE_SIZE): {
  page: number;
  limit: number;
  offset: number;
} {
  const { searchParams } = new URL(request.url);

  const toInt = (value: string | null, fallback: number) => {
    const parsed = parseInt(value ?? '', 10);
    return Number.isSafeInteger(parsed) ? parsed : fallback;
  };

  const page = Math.min(Math.floor(Number.MAX_SAFE_INTEGER / (maxLimit + 1)), Math.max(1, toInt(searchParams.get('page'), 1)));
  const limit = Math.min(maxLimit, Math.max(1, toInt(searchParams.get('limit'), defaultLimit)));
  const offset = (page - 1) * limit;

  return { page, limit, offset };
}
