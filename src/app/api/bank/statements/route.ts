import { STATEMENT_FORMATS, canWorkBank, uploadStatement, type StatementFormat } from '@/domain/bank';
import type { TableMapping } from '@/domain/bank/table';
import { err } from '@/domain/platform/result';
import { HTTP_STATUS_BY_CODE, type Result } from '@/domain/platform/types';
import { readBodyUpTo } from '@/app/api/read-body';
import { currentCtx } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const reply = (result: Result<unknown>) => Response.json(result, { status: result.ok ? 200 : HTTP_STATUS_BY_CODE[result.error.code] });

/** POST /api/bank/statements — multipart: file, format (`1c` | `xlsx` | `table`), accountId (для xlsx и таблицы), mapping (JSON, для таблицы) → Result<UploadResult>. Права и чужой счёт — в `uploadStatement`; Origin сверяет src/proxy.ts. */
export async function POST(request: Request): Promise<Response> {
  const ctx = await currentCtx();
  if (!ctx) return reply(err('UNAUTHENTICATED'));
  if (!canWorkBank(ctx.actor)) return reply(err('FORBIDDEN')); // роль без банка — 403 до чтения тела
  const body = await readBodyUpTo(request, MAX_BODY_BYTES);
  if (body.isTooLarge) return reply(err('VALIDATION', 'files.tooLarge'));
  const form = await new Response(body.bytes, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData().catch(() => null);
  const file = form?.get('file'); const format = String(form?.get('format') ?? '');
  if (!(file instanceof Blob) || file.size === 0 || !STATEMENT_FORMATS.includes(format as StatementFormat)) return reply(err('VALIDATION', 'errors.validation'));
  let mapping: TableMapping | null = null;
  if (format === 'table') {
    try { mapping = JSON.parse(String(form?.get('mapping') ?? '')) as TableMapping; } catch { return reply(err('VALIDATION', 'errors.validation')); } // форму проверяет zod в uploadStatement
  }
  return reply(await uploadStatement(ctx, { bytes: new Uint8Array(await file.arrayBuffer()), format: format as StatementFormat, fileName: file instanceof File ? file.name : null, accountId: String(form?.get('accountId') ?? '') || null, mapping }));
}
