import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { serviceWorkerSource } from '@/offline/sw-source';

export const dynamic = 'force-dynamic';

let buildId: Promise<string> | null = null;
/** Id сборки Next — имя кэша service worker: новая сборка → новый кэш, старый удаляется при активации. */
const readBuildId = () => (buildId ??= readFile(path.join(process.cwd(), '.next', 'BUILD_ID'), 'utf8').then((s) => s.trim(), (error: unknown) => {
  buildId = null; // следующий запрос прочитает заново
  // В собранной версии без id сборки кэш не назвать, а «dev» никогда бы не сменился — старые кэши жили бы вечно.
  if (process.env.NODE_ENV === 'production') throw new Error('GET /sw.js: нет .next/BUILD_ID — имя кэша service worker не из чего взять', { cause: error });
  return 'dev';
}));

/** GET /sw.js — service worker; его регистрирует только собранная версия (§2). */
export async function GET(): Promise<Response> {
  return new Response(serviceWorkerSource(await readBuildId()), {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache, no-store, must-revalidate' },
  });
}
