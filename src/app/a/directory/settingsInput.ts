import type { Settings, Thresholds } from '@/domain/catalog/types';
import { MONEY_THRESHOLDS } from '@/domain/platform/defaults';
import type { FormValues } from '@/ui/identity/EntityForm';
import { parseDecimal, parseMoney } from '@/ui/kit/numbers';

const str = (v: FormValues[string] | undefined) => String(v ?? '').trim();
/** Пусто → null; не число → NaN: его отклонит zod команды с ошибкой под полем. */
const parsed = (v: FormValues[string] | undefined, parse: (s: string) => number | null | undefined) =>
  (str(v) === '' ? null : (parse(str(v)) ?? Number.NaN));

export type SettingsInput = Partial<Omit<Settings, 'thresholds'>> & { thresholds: Partial<Thresholds> };

/**
 * Форма одной группы настроек → вход `updateSettings` (M-9). Пороги приходят полями «thresholds.<ключ>»; денежные вводятся в
 * рублях, хранятся в копейках. Общие поля (пояс, валюта) уходят только если они есть в форме: форма порогов их не перезаписывает.
 */
export function settingsInputFromForm(v: FormValues): SettingsInput {
  const thresholds = Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith('thresholds.')).map(([k, value]) => {
    const name = k.slice('thresholds.'.length);
    const isMoney = (MONEY_THRESHOLDS as readonly string[]).includes(name);
    return [name, parsed(value, isMoney ? parseMoney : parseDecimal) ?? Number.NaN];
  }));
  const general = 'timezone' in v ? { timezone: str(v.timezone), currency: str(v.currency), currencySymbol: str(v.currencySymbol) } : {};
  return { ...general, thresholds };
}
