import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_MESSAGE_KEYS } from '@/domain/platform/result';
import {
  ALERT_STATUSES, BASE_UNITS, DISCREPANCY_STATUSES, DOC_KINDS, DOC_STATUSES, DOC_TYPES, SUGGESTION_STATUSES, ERROR_CODES, LOCALES, LOCATION_TYPES, REQUEST_STATUSES, ROLES, TASK_STATUSES,
} from '@/domain/platform/types';
import { loadMessages, type Messages } from './messages';

const DIR = path.resolve('messages');

function flatKeys(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object') return [prefix];
  return Object.entries(value).flatMap(([key, item]) => flatKeys(item, prefix ? `${prefix}.${key}` : key));
}
const fileKeys = (locale: string, file: string) =>
  flatKeys(JSON.parse(readFileSync(path.join(DIR, locale, file), 'utf8'))).sort();
const lookup = (messages: Messages, key: string): unknown =>
  key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages);

describe('словари ru и uz (§13 «Языки»)', () => {
  it('у ru и uz одни и те же файлы и одни и те же ключи в каждом', () => {
    const ruFiles = readdirSync(path.join(DIR, 'ru')).sort();
    expect(ruFiles).toEqual(expect.arrayContaining(['common.json', 'errors.json']));
    expect(readdirSync(path.join(DIR, 'uz')).sort()).toEqual(ruFiles);
    for (const file of ruFiles) expect(fileKeys('uz', file), `uz/${file}`).toEqual(fileKeys('ru', file));
  });

  it.each(LOCALES)('%s: загрузчик сливает namespace, нет пустых строк', async (locale) => {
    const messages = await loadMessages(locale);
    expect(Object.keys(messages)).toEqual(expect.arrayContaining(['common', 'errors']));
    for (const key of flatKeys(messages)) expect(lookup(messages, key), key).toMatch(/\S/);
  });

  it.each(LOCALES)('%s: common — виды и подвиды документов, все статусы §7, роли, типы точек, единицы', async (locale) => {
    const messages = await loadMessages(locale);
    const required = [
      ...DOC_TYPES.map((t) => `common.docType.${t}`),
      ...DOC_STATUSES.map((s) => `common.docStatus.${s}`),
      ...REQUEST_STATUSES.map((s) => `common.requestStatus.${s}`),
      ...TASK_STATUSES.map((s) => `common.taskStatus.${s}`),
      ...ALERT_STATUSES.map((s) => `common.alertStatus.${s}`),
      ...DISCREPANCY_STATUSES.map((s) => `common.discrepancyStatus.${s}`),
      ...SUGGESTION_STATUSES.map((s) => `common.suggestionStatus.${s}`),
      ...DOC_KINDS.map((k) => `common.docKind.${k}`),
      ...ROLES.map((r) => `common.role.${r}`),
      ...LOCATION_TYPES.map((t) => `common.locationType.${t}`),
      ...BASE_UNITS.map((u) => `common.unit.${u}`),
    ];
    for (const key of required) expect(lookup(messages, key), key).toBeTypeOf('string');
  });

  it.each(LOCALES)('%s: errors — текст для каждого ErrorCode', async (locale) => {
    const messages = await loadMessages(locale);
    for (const code of ERROR_CODES) expect(lookup(messages, ERROR_MESSAGE_KEYS[code]), code).toBeTypeOf('string');
  });

  it('единицы и кнопка обратной связи — как в §13', async () => {
    const [ru, uz] = [await loadMessages('ru'), await loadMessages('uz')];
    expect(BASE_UNITS.map((u) => lookup(ru, `common.unit.${u}`))).toEqual(['кг', 'л', 'шт']);
    expect(BASE_UNITS.map((u) => lookup(uz, `common.unit.${u}`))).toEqual(['kg', 'l', 'dona']);
    expect(lookup(ru, 'common.feedback.send')).toBe('Отправить админу');
    expect(lookup(uz, 'common.feedback.send')).toBe("Adminga jo'natish");
  });
});
