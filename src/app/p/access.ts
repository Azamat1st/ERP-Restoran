import { err, ok } from '@/domain/platform/result';
import type { Ctx, Result } from '@/domain/platform/types';
import { ACT_AS_PURCHASER, currentCtx, getSessionState } from '@/ui/identity/server';

/**
 * Экраны /p и API закупщика (§4, R14.4): закупщик; админ — только через «Работать за: Закупщик» (запись получает метку
 * «выполнил админ» в ledger). Домен этого не видит (у админа actingLocationId = null), поэтому правило держит веб.
 * Только читает сессию — cookie не обновляет (иначе Next перерисует страницу посреди действия).
 */
export async function purchaserAccess(): Promise<Result<Ctx>> {
  const { session, actAs } = await getSessionState();
  if (!session || session.mustChangePassword) return err('UNAUTHENTICATED');
  const role = session.actor.role;
  if (role !== 'purchaser' && !(role === 'admin' && actAs === ACT_AS_PURCHASER)) return err('FORBIDDEN', 'purchasing.err.actAsPurchaser');
  const ctx = await currentCtx();
  return ctx ? ok(ctx) : err('UNAUTHENTICATED');
}
