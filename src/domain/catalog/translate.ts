// Перевод по словарю messages/<locale>/*.json — тот же, что у экранов. Один на домен: выгрузка отчётов и шаблон импорта.
import type { Locale } from '@/domain/platform/types';
import { loadMessages } from '@/i18n/messages';

export type Translate = (key: string) => string;

export async function translator(locale: Locale): Promise<Translate> {
  const messages = await loadMessages(locale);
  return (key) => {
    const value = key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), messages);
    return typeof value === 'string' ? value : key;
  };
}
