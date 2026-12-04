import { HTTP_STATUS_BY_CODE, type Result } from '@/domain/platform/types';
import { getPurchaseBootstrap } from '@/domain/purchasing';
import { purchaserAccess } from '@/app/p/access';

export const dynamic = 'force-dynamic';

const reply = (result: Result<unknown>) => Response.json(result, { status: result.ok ? 200 : HTTP_STATUS_BY_CODE[result.error.code] });

/** GET /api/purchaser/bootstrap → Result<PurchaseBootstrap>: всё, что форме закупки нужно без сети (таск 08 кэширует). */
export async function GET(): Promise<Response> {
  const access = await purchaserAccess();
  if (!access.ok) return reply(access);
  return reply(await getPurchaseBootstrap(access.data));
}
