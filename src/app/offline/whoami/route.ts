import { err, ok } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';

/**
 * GET /offline/whoami → Result<{ userId }>: чья сессия сейчас. Страница из кэша service worker (форма закупки, отчёт смены) сверяет с ним
 * своего владельца (§15, M.3.14). Отвечает любому вошедшему — свой id и так известен ему из сессии.
 */
export async function GET(): Promise<Response> {
  const ctx = await currentCtx();
  const result = ctx ? ok({ userId: ctx.actor.userId }) : err('UNAUTHENTICATED');
  return Response.json(result, { status: result.ok ? 200 : HTTP_STATUS_BY_CODE[result.error.code], headers: { 'Cache-Control': 'no-store' } });
}
