import { getSettings } from '@/domain/catalog';
import { DEFAULT_THRESHOLDS } from '@/domain/platform/defaults';
import { EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { adminCtx } from '@/ui/identity/server';
import { moneyToInput } from '@/ui/kit/numbers';
import { Screen } from '@/ui/kit/Screen';
import { saveSettingsAction } from '../directory/actions';

/** Настройки (§16): пояс, валюта и все пороги с проверкой; каждое изменение — в журнал изменений. */
export default async function SettingsPage() {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const settings = await getSettings();
  const keys = Object.keys(DEFAULT_THRESHOLDS) as (keyof typeof DEFAULT_THRESHOLDS)[];
  const fields: FormField[] = [
    { name: 'timezone', labelKey: 'catalog.settings.timezone', kind: 'text' },
    { name: 'currency', labelKey: 'catalog.settings.currency', kind: 'text' },
    { name: 'currencySymbol', labelKey: 'catalog.settings.currencySymbol', kind: 'text' },
    ...keys.map((key): FormField => ({ name: `thresholds.${key}`, labelKey: `catalog.settings.threshold.${key}`,
      labelValues: { currency: settings.currencySymbol }, kind: 'decimal' })),
  ];
  const initial = {
    timezone: settings.timezone, currency: settings.currency, currencySymbol: settings.currencySymbol,
    ...Object.fromEntries(keys.map((key) => [`thresholds.${key}`,
      key === 'receiptTotalTolerancePerLine' ? moneyToInput(settings.thresholds[key]) : String(settings.thresholds[key]).replace('.', ',')])),
  };
  return (
    <Screen titleKey="catalog.settings.title">
      <EntityForm submitLabelKey="common.action.save" action={saveSettingsAction} fields={fields} initial={initial} />
    </Screen>
  );
}
