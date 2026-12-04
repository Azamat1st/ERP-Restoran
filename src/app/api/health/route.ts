import { pingDb } from '@/domain/platform/db';

export const dynamic = 'force-dynamic';

/** GET /api/health → { ok: true, db: boolean }. */
export async function GET(): Promise<Response> {
  return Response.json({ ok: true, db: await pingDb() });
}
