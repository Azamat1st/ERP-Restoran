import { getBadges } from '@/domain/reports';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';

/** GET /api/badges → Result<Badges>; колокольчик опрашивает раз в минуту. */
export async function GET(): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return Response.json(err('UNAUTHENTICATED'), { status: HTTP_STATUS_BY_CODE.UNAUTHENTICATED });
  const result = await getBadges(ctx);
  return Response.json(result, { status: result.ok ? 200 : HTTP_STATUS_BY_CODE[result.error.code], headers: { 'Cache-Control': 'private, no-store' } });
}
