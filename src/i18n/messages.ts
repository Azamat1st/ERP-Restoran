import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locale } from '@/domain/platform/types';

export type Messages = Record<string, unknown>;

const MESSAGES_DIR = path.join(process.cwd(), 'messages');
const cache = new Map<Locale, Promise<Messages>>();

/** Сливает messages/<locale>/<namespace>.json в один объект { namespace: {...} }. Каждый таск пишет свои namespace. */
async function readAll(locale: Locale): Promise<Messages> {
  const dir = path.join(MESSAGES_DIR, locale);
  const names = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort();
  const entries = await Promise.all(
    names.map(async (name) => [name.slice(0, -'.json'.length), JSON.parse(await readFile(path.join(dir, name), 'utf8'))] as const),
  );
  return Object.fromEntries(entries);
}

export function loadMessages(locale: Locale): Promise<Messages> {
  if (process.env.NODE_ENV !== 'production') return readAll(locale);
  let messages = cache.get(locale);
  if (!messages) {
    messages = readAll(locale);
    cache.set(locale, messages);
  }
  return messages;
}
