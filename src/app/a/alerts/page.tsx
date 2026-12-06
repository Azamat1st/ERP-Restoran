import { getTranslations } from 'next-intl/server';
import { ALERT_TYPES, type AlertStatus, type AlertType, listAlerts } from '@/domain/alerts';
import { getSettings, listLocations } from '@/domain/catalog';
import { listUsers } from '@/domain/identity';
import { ALERT_STATUSES } from '@/domain/platform/types';
import { AlertFilters } from '@/ui/alerts/AlertFilters';
import { AlertList } from '@/ui/alerts/AlertList';
import { networkCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { TONE_CLASSES } from '@/ui/kit/tone';
import { SectionTabs } from '@/ui/nav/SectionTabs';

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

const stripEmpty = (sp: Search): Record<string, string> =>
  Object.fromEntries(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '' && e[0] !== 'cursor'));

/** Тревоги админа (U-25): старые сверху, кнопки в карточке, фильтры статус · вид · точка · период в листе «Фильтры», по 50. */
export default async function AlertsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await networkCtx();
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
  const all = { value: '', label: t('alerts.filter.all') };

  return (
    <Screen titleKey="alerts.title">
      <SectionTabs />
      <div className="flex flex-col gap-4">
        <AlertFilters
          defaultStatus={ACTIVE}
          values={{ status: sp.status ?? ACTIVE, type: type ?? '', location: sp.location ?? '', from: sp.from ?? '', to: sp.to ?? '' }}
          statusOptions={[{ value: ACTIVE, label: t('alerts.filter.active') }, { value: ALL, label: t('alerts.filter.all') },
            ...ALERT_STATUSES.map((s) => ({ value: s, label: t(`common.alertStatus.${s}`) }))]}
          typeOptions={[all, ...ALERT_TYPES.map((v) => ({ value: v, label: t(`alerts.type.${v}`) }))]}
          locationOptions={[all, ...(locs.ok ? locs.data : []).map((l) => ({ value: l.id, label: l.name }))]}
        />
        {!page.ok && <p role="alert" className={`rounded-card border p-3 text-body ${TONE_CLASSES.bad}`}>{t(page.error.messageKey)}</p>}
        {page.ok && <AlertList items={items} timeZone={settings.timezone} currencySymbol={settings.currencySymbol} employees={employees} moreHref={moreHref} />}
      </div>
    </Screen>
  );
}
