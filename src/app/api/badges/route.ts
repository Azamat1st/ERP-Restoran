import { countMyTasks, getBadges } from '@/domain/reports';
import { ok } from '@/domain/platform/result';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';

/** GET /api/badges → Result<Badges & { taskCount }>; меню опрашивает раз в минуту. */
export async function GET(): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return Response.json(err('UNAUTHENTICATED'), { status: HTTP_STATUS_BY_CODE.UNAUTHENTICATED });
  const badges = await getBadges(ctx);
  const result = badges.ok ? ok({ ...badges.data, taskCount: await countMyTasks(ctx) }) : badges;
  return Response.json(result, { status: result.ok ? 200 : HTTP_STATUS_BY_CODE[result.error.code], headers: { 'Cache-Control': 'private, no-store' } });
}
