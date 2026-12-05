import { can } from '@/domain/identity';
import { employeesImportTemplateCsv } from '@/domain/payroll';
import { currentCtx } from '@/ui/identity/server';

/** Шаблон загрузки сотрудников: CSV с BOM, чтобы Excel открыл кириллицу. */
export async function GET() {
  const ctx = await currentCtx();
  if (!ctx || !can(ctx.actor, 'payroll.official.import')) return new Response(null, { status: 403 });
  return new Response(`﻿${employeesImportTemplateCsv()}`, {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="employees-template.csv"', 'cache-control': 'no-store' },
  });
}
