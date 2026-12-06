import { officialTemplateBytes } from '@/domain/payroll';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';

/** GET /ip/payroll/template — шаблон ERP для файла 1С (заготовка «[демо]»: образца заказчика пока нет). Только роли с правом загрузки. */
export async function GET(): Promise<Response> {
  const ctx = await currentCtx();
  const role = ctx?.actor.role;
  if (!ctx) return new Response(null, { status: 401 });
  if (role !== 'ip_accountant' && role !== 'chief_accountant' && role !== 'admin') return new Response(null, { status: 403 });
  return new Response(Buffer.from(await officialTemplateBytes()), { headers: {
    'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': 'attachment; filename="1c-zarplata-shablon.xlsx"', 'cache-control': 'private, no-store' } });
}
