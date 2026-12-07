import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { MONEY_THRESHOLDS, THRESHOLD_GROUP_KEYS, THRESHOLD_GROUPS, type Thresholds, type ThresholdGroup } from '@/domain/platform/defaults';
import { EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { moneyToInput } from '@/ui/kit/numbers';
import { SectionTabs } from '@/ui/nav/SectionTabs';
import { Tabs } from '@/ui/kit/Tabs';
import { saveSettingsAction } from '../directory/actions';

/** Первая вкладка — пояс и валюта; дальше — группы порогов M.3.7. */
const GENERAL = 'general';
type Tab = typeof GENERAL | ThresholdGroup;
const TABS: readonly Tab[] = [GENERAL, ...THRESHOLD_GROUPS];
const isTab = (v: string | undefined): v is Tab => (TABS as readonly string[]).includes(v ?? '');
/** Подсказка под полем есть не у каждого порога — только у тех, что названы в словаре. */
const HINTED: readonly string[] = ['priceSanityFactor', 'duplicateNoNumberDays', 'photoTimeWindowMinutes', 'clockSkewFlagMinutes'];

const isMoney = (key: keyof Thresholds) => (MONEY_THRESHOLDS as readonly string[]).includes(key);

/**
 * Настройки по группам (M-9): пояс и валюта, затем пороги товара, кассы, банка, закупок и долгов, зарплаты, экрана учредителей.
 * Форма одной группы шлёт только свои поля; каждая правка пишется в журнал изменений командой `updateSettings`.
 */
export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ group?: string }> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [{ group }, settings, t] = await Promise.all([searchParams, getSettings(), getTranslations()]);
  const active: Tab = isTab(group) ? group : GENERAL;
  const keys: readonly (keyof Thresholds)[] = active === GENERAL ? [] : THRESHOLD_GROUP_KEYS[active];
  const fields: FormField[] = active === GENERAL
    ? [{ name: 'timezone', labelKey: 'catalog.settings.timezone', kind: 'text', hintKey: 'catalog.settings.hint.timezone' }, // пояс по умолчанию — Europe/Moscow (R54)
      { name: 'currency', labelKey: 'catalog.settings.currency', kind: 'text' },
      { name: 'currencySymbol', labelKey: 'catalog.settings.currencySymbol', kind: 'text' }]
    : keys.map((key): FormField => ({ name: `thresholds.${key}`, labelKey: `catalog.settings.threshold.${key}`,
      labelValues: { currency: settings.currencySymbol }, kind: 'decimal', hintKey: HINTED.includes(key) ? `catalog.settings.hint.${key}` : undefined }));
  const initial = active === GENERAL
    ? { timezone: settings.timezone, currency: settings.currency, currencySymbol: settings.currencySymbol }
    : Object.fromEntries(keys.map((key) => [`thresholds.${key}`,
      isMoney(key) ? moneyToInput(settings.thresholds[key]) : String(settings.thresholds[key]).replace('.', ',')]));
  return (
    <Screen titleKey="catalog.settings.title">
      <SectionTabs />
      <div className="flex flex-col gap-4">
        <Tabs activeId={active} tabs={TABS.map((id) => ({ id, label: t(`catalog.settings.group.${id}`), href: id === GENERAL ? '/a/settings' : `/a/settings?group=${id}` }))} />
        <section aria-label={t(`catalog.settings.group.${active}`)} className="rounded-card bg-white p-4">
          <EntityForm key={active} submitLabelKey="common.action.save" action={saveSettingsAction} fields={fields} initial={initial} />
        </section>
      </div>
    </Screen>
  );
}
