import { purchaserAccess } from '@/app/p/access';
import { ok } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE } from '@/domain/platform/types';

export const dynamic = 'force-dynamic';

/** GET /offline/whoami → Result<{ userId }>: чья сессия сейчас. Форма из кэша service worker сверяет с ним своего владельца (§15). */
export async function GET(): Promise<Response> {
  const access = await purchaserAccess();
  const result = access.ok ? ok({ userId: access.data.actor.userId }) : access;
  return Response.json(result, { status: result.ok ? 200 : HTTP_STATUS_BY_CODE[result.error.code], headers: { 'Cache-Control': 'no-store' } });
}
