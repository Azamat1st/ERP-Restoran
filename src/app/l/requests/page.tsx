import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { getLocationHome, getRequest } from '@/domain/movement';
import type { Ctx, Locale } from '@/domain/platform/types';
import { formatDate, formatDateTime, formatQty } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { StatusBadge } from '@/ui/kit/StatusBadge';
import { TONE_CLASSES, type Tone } from '@/ui/kit/tone';
import { DataTable } from '@/ui/table/DataTable';
import { queryToFilters } from '@/ui/table/query';
import { RequestControls } from './RequestControls';

const STATE_TONE: Record<string, Tone> = { in_transit: 'transit', received: 'ok', purchased: 'ok', closed: 'neutral', waiting: 'warn', picking: 'warn',
  at_purchaser: 'warn' };

const LIST_HREF = '/l/requests';
type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type At = (iso: string) => string;

/**
 * «Мои заявки» — отчёт my_requests (§12) с листанием, фильтром статуса и выгрузкой; номер ведёт к заявке. Одна заявка — `?id=`
 * (из таблицы — `?edit=` с её фильтрами, «назад» возвращает к ним): статус заявки и строк, «Отменить», «Закрыть остаток».
 */
export default async function RequestsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const sp = await searchParams;
  const params = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])));
  const id = params.get('id') ?? params.get('edit');
  params.delete('id');
  params.delete('edit');
  const [settings, locale, t] = await Promise.all([getSettings(), getLocale() as Promise<Locale>, getTranslations()]);
  const at: At = (iso) => formatDateTime(iso, { locale, timeZone: settings.timezone });
  if (id) return <RequestDetail ctx={ctx} id={id} backHref={params.size > 0 ? `${LIST_HREF}?${params.toString()}` : LIST_HREF} at={at} t={t} locale={locale} />;
  return (
    <Screen titleKey="movement.request.listTitle" backHref="/l" primaryAction={{ labelKey: 'movement.request.newTitle', href: '/l/requests/new' }}>
      {/* my_requests открыт только сотрудникам точки; админ «за точку» видит прежний список последних заявок точки. */}
      {ctx.actor.role === 'admin' ? <PointRequests ctx={ctx} at={at} t={t} />
        : <DataTable reportId="my_requests" initialFilters={queryToFilters(params)} editHref={LIST_HREF} />}
    </Screen>
  );
}

type Translator = Awaited<ReturnType<typeof getTranslations>>;

async function RequestDetail({ ctx, id, backHref, at, t, locale }: { ctx: Ctx; id: string; backHref: string; at: At; t: Translator; locale: Locale }) {
  const req = await getRequest(ctx, { requestId: id });
  if (!req.ok) return req.error.code === 'NOT_FOUND' ? <Screen titleKey="movement.request.listTitle" backHref={backHref}><EmptyState titleKey="errors.notFound" /></Screen> : <NoAccess />;
  const r = req.data;
  return (
    <Screen titleKey="movement.request.viewTitle" titleValues={{ number: r.number }} backHref={backHref}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={r.status} kind="request" />
          <span className="text-body text-ink-muted">{r.locationName} · {at(r.createdAt)} · {t('movement.request.author', { name: r.authorName })}</span>
        </div>
        {r.urgent && <p className={`rounded-card border p-3 text-body ${TONE_CLASSES.warn}`}>{t('movement.request.urgentMark', { reason: r.urgentReason ?? '' })}</p>}
        {r.neededBy && <p className="text-body font-semibold">{t('movement.request.neededBy')}: {formatDate(r.neededBy)}</p>}
        {r.note && <p className="text-body">{r.note}</p>}
        {r.closedReason && <p className="text-body text-ink-muted">{t('movement.request.closedReason', { reason: r.closedReason })}</p>}
        {r.explanations.map((e) => (
          <p key={e.at} className={`rounded-card border p-3 text-body ${TONE_CLASSES.neutral}`}>
            {t('movement.request.overdueAnswer', { name: e.authorName, at: at(e.at), text: e.text })}
          </p>
        ))}
        <ul className="space-y-3">
          {r.lines.map((l) => (
            <li key={l.id} className="space-y-1 rounded-card border border-line bg-white p-3">
              <div className="flex items-start justify-between gap-2">
                <span className="text-h2 font-semibold">{l.productName}</span>
                <span className={`rounded-control border px-2 text-body font-medium ${TONE_CLASSES[STATE_TONE[l.state] ?? 'neutral']}`}>{t(`movement.lineState.${l.state}`)}</span>
              </div>
              {/* Принимающей стороне до приёмки и в окне пересчёта сервер не отдаёт «отгружено» (§4, D06): только состояние строки и своё «просили». */}
              <p className="text-body text-ink-muted">
                {l.shippedQty === null
                  ? t('movement.request.asked', { qty: formatQty(l.qty, locale), unit: t(`common.unit.${l.unit}`) })
                  : t('movement.request.shipped', { shipped: formatQty(l.shippedQty, locale), qty: formatQty(l.qty, locale), unit: t(`common.unit.${l.unit}`) })}
              </p>
              <p className="text-body text-ink-muted">
                {l.source.kind === 'location' ? t('movement.request.source', { name: l.source.name }) : t('movement.request.sourcePurchaser')}
              </p>
            </li>
          ))}
        </ul>
        <RequestControls requestId={r.id} canCancel={r.canCancel} canClose={r.canClose} />
      </div>
    </Screen>
  );
}

async function PointRequests({ ctx, at, t }: { ctx: Ctx; at: At; t: Translator }) {
  const home = await getLocationHome(ctx);
  if (!home.ok) return <NoAccess />;
  const items = home.data.myRequests;
  return items.length === 0 ? <EmptyState titleKey="movement.request.empty" /> : (
    <ul className="space-y-3">
      {items.map((r) => (
        <li key={r.requestId}>
          <Link href={`${LIST_HREF}?id=${r.requestId}`} className="block space-y-1 rounded-card border border-line bg-white p-4">
            <span className="flex items-center justify-between gap-2">
              <span className="text-h2 font-semibold">{t('movement.home.requestTitle', { number: r.number })}</span>
              <StatusBadge status={r.status} kind="request" />
            </span>
            <span className="block text-body text-ink-muted">
              {r.urgent && <span className="mr-2 font-semibold text-red-text">{t('movement.home.urgent')}</span>}
              {at(r.createdAt)} · {t('movement.home.lineCount', { count: r.lineCount })}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
