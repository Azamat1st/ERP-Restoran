import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ALERT_TYPES, type AlertStatus, type AlertType, listAlerts } from '@/domain/alerts';
import { getSettings, listLocations } from '@/domain/catalog';
import { listUsers } from '@/domain/identity';
import { ALERT_STATUSES } from '@/domain/platform/types';
import { AlertCard } from '@/ui/alerts/AlertCard';
import { adminCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { Screen } from '@/ui/kit/Screen';
import { INPUT, SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';

type Search = { status?: string; type?: string; location?: string; from?: string; to?: string; cursor?: string };

/** По умолчанию — то, что ждёт решения: открытые и ждущие объяснения. */
const ACTIVE = 'active';
const ACTIVE_STATUSES: AlertStatus[] = ['open', 'waiting_explanation'];
const ALL = 'all';

const isOneOf = <T extends string>(list: readonly T[], value: string | undefined): value is T => list.includes(value as T);

function statusFilter(value: string | undefined): AlertStatus[] | undefined {
  if (value === ALL) return undefined;
  return isOneOf(ALERT_STATUSES, value) ? [value] : ACTIVE_STATUSES;
}

/** Тревоги админа (§11, история 60): старые сверху, кнопки в карточке, фильтры статус · вид · точка · период, по 50. */
export default async function AlertsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const sp = await searchParams;
  const t = await getTranslations();
  const type = isOneOf(ALERT_TYPES, sp.type) ? sp.type : undefined;
  const [page, locs, users, settings] = await Promise.all([
    listAlerts(ctx, { status: statusFilter(sp.status), type: type ? [type as AlertType] : undefined, locationId: sp.location || undefined,
      from: sp.from || undefined, to: sp.to || undefined, cursor: sp.cursor || null }),
    listLocations(ctx, {}),
    listUsers(ctx, { active: true }),
    getSettings(),
  ]);
  const employees = (users.ok ? users.data : []).filter((u) => u.role !== 'admin')
    .map((u) => ({ id: u.id, name: `${u.fullName} · ${t(`common.role.${u.role}`)}` }));
  const items = page.ok ? page.data.items : [];
  const nextCursor = page.ok ? page.data.nextCursor : null;
  const moreHref = nextCursor ? `/a/alerts?${new URLSearchParams({ ...stripEmpty(sp), cursor: nextCursor })}` : null;

  return (
    <Screen titleKey="alerts.title">
      <form method="get" className="mb-4 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Select name="status" label={t('alerts.filter.status')} value={sp.status ?? ACTIVE}
          options={[{ value: ACTIVE, label: t('alerts.filter.active') }, { value: ALL, label: t('alerts.filter.all') },
            ...ALERT_STATUSES.map((s) => ({ value: s, label: t(`common.alertStatus.${s}`) }))]} />
        <Select name="type" label={t('alerts.filter.type')} value={type ?? ''}
          options={[{ value: '', label: t('alerts.filter.all') }, ...ALERT_TYPES.map((v) => ({ value: v, label: t(`alerts.type.${v}`) }))]} />
        <Select name="location" label={t('alerts.filter.location')} value={sp.location ?? ''}
          options={[{ value: '', label: t('alerts.filter.all') }, ...(locs.ok ? locs.data : []).map((l) => ({ value: l.id, label: l.name }))]} />
        <DateField name="from" label={t('alerts.filter.from')} value={sp.from} />
        <DateField name="to" label={t('alerts.filter.to')} value={sp.to} />
        <button type="submit" className={`${SECONDARY_BUTTON} self-end`}>{t('alerts.filter.apply')}</button>
      </form>
      {!page.ok && <p role="alert" className={`mb-4 rounded-xl border p-3 text-base ${TONE_CLASSES.bad}`}>{t(page.error.messageKey)}</p>}
      {page.ok && items.length === 0 ? <EmptyState titleKey="alerts.empty" /> : (
        <div className="space-y-3">
          {items.map((alert) => <AlertCard key={alert.id} alert={alert} timeZone={settings.timezone} currencySymbol={settings.currencySymbol}
            employees={employees} />)}
        </div>
      )}
      {moreHref && <Link href={moreHref} className={`${SECONDARY_BUTTON} mt-4 w-full`}>{t('alerts.filter.more')}</Link>}
    </Screen>
  );
}

const stripEmpty = (sp: Search): Record<string, string> =>
  Object.fromEntries(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '' && e[0] !== 'cursor'));

function Select({ name, label, value, options }: { name: string; label: string; value: string; options: { value: string; label: string }[] }) {
  return (
    <label className="block space-y-1 text-base">
      <span>{label}</span>
      <select name={name} defaultValue={value} className={INPUT}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

function DateField({ name, label, value }: { name: string; label: string; value: string | undefined }) {
  return (
    <label className="block space-y-1 text-base">
      <span>{label}</span>
      <input type="date" name={name} defaultValue={value ?? ''} className={INPUT} />
    </label>
  );
}
