// Чужой секрет на общем телефоне: PIN второго подписанта живёт в очереди только пока запись может уйти, а снимки смены — пока их держит запись.
import { localPhotoKey } from './shift-photos';
import { offlineDb, type OutboxItem } from './idb';

/** Запись без PIN подписанта (остальное — как было). Закупки и записи без PIN возвращаются как есть. */
export function withoutPin(item: OutboxItem): OutboxItem {
  if (item.type !== 'shift' || !item.payload.close?.signer || !('pin' in item.payload.close.signer)) return item;
  const signer: Record<string, unknown> = { ...item.payload.close.signer };
  delete signer.pin;
  return { ...item, payload: { ...item.payload, close: { ...item.payload.close, signer: signer as typeof item.payload.close.signer } } };
}

/** Выход и вход другого: у всех смен очереди стирается PIN, записи остаются ждать владельца; снимки без записи стираются. */
export async function forgetShiftSecrets(): Promise<void> {
  const db = await offlineDb();
  const items = await db.getAll('outbox');
  await Promise.all(items.map((item) => {
    const clean = withoutPin(item);
    return clean === item ? null : db.put('outbox', clean);
  }));
  const kept = new Set(items.flatMap((i) => (i.type === 'shift' ? ((i.form as { localPhotoIds?: string[] } | null)?.localPhotoIds ?? []) : [])).map(localPhotoKey));
  const keys = (await db.getAllKeys('drafts')).filter((k) => k.startsWith(localPhotoKey('')) && !kept.has(k));
  await Promise.all(keys.map((k) => db.delete('drafts', k)));
}
