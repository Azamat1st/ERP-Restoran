import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { getSettings } from '@/domain/catalog';
import { type DocumentLineView, type DocumentView, getDocument } from '@/domain/ledger';
import { cancelRecordRights } from '@/domain/movement';
import type { Actor, Ctx, Locale } from '@/domain/platform/types';
import { formatDateTime, formatMoney, formatQty } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { StatusBadge } from '@/ui/kit/StatusBadge';
import { Tag } from '@/ui/kit/Tag';
import { showsAct } from '@/app/p/_doc/act';
import { PurchaseAct } from '@/app/p/_doc/PurchaseAct';
import { seesMoney } from '@/domain/ledger/access';
import { PurchaseControls } from '@/app/p/_doc/PurchaseControls';
import { type TransferRights, transferRights } from './correction';
import { SaleBlock } from './SaleBlock';
import { ReceivingBlock } from './ReceivingBlock';
import { AdvanceLine } from './AdvanceLine';
import { PurchasePaymentBlock } from '@/ui/debts/PurchasePaymentBlock';
import { DeliveryDatesBlock } from './DeliveryDatesBlock';
import { ShowInJournal } from '@/ui/dashboard/ShowInJournal';
import { ProductionBlock } from '@/ui/production/ProductionBlock';
import { CuttingBlock } from '@/ui/production/CuttingBlock';
import { backTargetFrom } from './backTarget';
import { CancelControl, type CancelKind } from './CancelControl';
import { TransferControls } from './TransferControls';
import { StockMonthBlock } from './StockMonthBlock';
import { stockEditView } from './stockMonth';

type Translator = Awaited<ReturnType<typeof getTranslations>>;
type Fmt = { at: (iso: string, withSeconds?: boolean) => string; money: (kopecks: number) => string; qty: (line: DocumentLineView) => string };
const HISTORY_TAB = 'history';
const DEFAULT_BACK = '/tasks';

/** Экран документа (истории 18, 81): шапка, откуда → куда, строки, фото, метки; вкладка «История» — версии и события. */
export default async function DocumentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  const result = await getDocument(ctx, { id });
  if (!result.ok) {
    if (result.error.code === 'FORBIDDEN') return <NoAccess />;
    notFound();
  }
  const doc = result.data;
  const [t, locale, settings] = await Promise.all([getTranslations(), getLocale() as Promise<Locale>, getSettings()]);
  const fmt: Fmt = {
    at: (iso, withSeconds = false) => formatDateTime(iso, { locale, timeZone: settings.timezone, withSeconds }),
    money: (kopecks) => formatMoney(kopecks, { locale, symbol: settings.currencySymbol }),
    qty: (line) => (line.qty === null ? '' : `${formatQty(line.qty, locale)} ${t(`common.unit.${line.unit}`)}`),
  };
  const isHistory = tab === HISTORY_TAB;
  const backHref = await backTarget(doc.id);
  const tabs = [
    { id: 'main', href: `/doc/${doc.id}`, label: t('ledger.document.tabMain') },
    { id: HISTORY_TAB, href: `/doc/${doc.id}?tab=${HISTORY_TAB}`, label: t('ledger.document.tabHistory') },
  ];
  // Закрытый месяц без разрешения: вместо «Исправить» / «Отменить» — полоса с просьбой (решение 6.7 части A1); отказ домена остаётся защитой.
  const stockEdit = await stockEditView(ctx, doc.id);
  const transfer = transferRights(ctx, doc);
  const cancel = stockEdit.locked ? null : cancelRights(ctx, doc, settings.thresholds.ownCancelWindowHours);

  return (
    <Screen titleKey="ledger.document.title" titleValues={{ type: t(`common.docType.${doc.type}`), number: doc.number }} backHref={backHref}
      tabs={{ items: tabs, activeId: isHistory ? HISTORY_TAB : 'main' }}>
      {ctx.actor.role === 'admin' && <div className="mb-4"><ShowInJournal locationId={doc.location.id} at={doc.createdAt} timeZone={settings.timezone} /></div>}
      {isHistory ? <History doc={doc} t={t} fmt={fmt} /> : (
        <>
          <Main doc={doc} t={t} fmt={fmt} viewer={ctx.actor} transfer={stockEdit.locked ? { ...transfer, canEdit: false, canCancel: false } : transfer} />
          <StockMonthBlock ctx={ctx} doc={doc} state={stockEdit.state} />
          <DeliveryDatesBlock ctx={ctx} doc={doc} />
          <AdvanceLine ctx={ctx} doc={doc} />
          <PurchasePaymentBlock ctx={ctx} doc={doc} />
          <ReceivingBlock ctx={ctx} doc={doc} locked={stockEdit.locked} />
          <SaleBlock ctx={ctx} doc={doc} locked={stockEdit.locked} />
          <ProductionBlock ctx={ctx} doc={doc} />
          <CuttingBlock ctx={ctx} doc={doc} />
          {cancel && <div className="mt-6"><CancelControl documentId={doc.id} kind={cancel.kind} number={doc.number} typeLabel={t(`common.docType.${doc.type}`)}
            reasonRequired={cancel.reasonRequired} /></div>}
        </>
      )}
    </Screen>
  );
}

/** «←» ведёт назад, откуда пришли (тот же сайт, не сам документ); без адреса — в «Задачи» (U.3.7 №21). */
async function backTarget(documentId: string): Promise<string> {
  const h = await headers();
  return backTargetFrom(h.get('referer'), h.get('host'), documentId, DEFAULT_BACK);
}

type CancelButton = { kind: CancelKind; reasonRequired: boolean };

/** Какую отмену показать на карточке: инвентаризацию — учредителю, «Отменить запись» — автору в окне и учредителю. Решает домен, здесь — только кнопка. */
function cancelRights(ctx: Ctx, doc: DocumentView, windowHours: number): CancelButton | null {
  if (doc.type === 'inventory') return doc.status === 'finished' && ctx.actor.role === 'admin' ? { kind: 'inventory', reasonRequired: true } : null;
  const rights = cancelRecordRights(ctx, doc, windowHours);
  return rights.canCancel ? { kind: 'record', reasonRequired: rights.reasonRequired } : null;
}

/** «−7» / «+10»: знак минуса — типографский, как в §3 («часы телефона: −7 мин»). */
const signed = (minutes: number) => (minutes > 0 ? `+${minutes}` : minutes < 0 ? `−${Math.abs(minutes)}` : '0');

/** Метки считает домен (marks); экран только подписывает их. */
function markLabels(doc: DocumentView, t: Translator, fmt: Fmt): string[] {
  const { marks } = doc;
  const labels: string[] = [];
  if (marks.offline && doc.recordedOfflineAt) {
    labels.push(t('ledger.mark.offline', { client: fmt.at(doc.recordedOfflineAt), server: fmt.at(doc.createdAt) }));
  }
  if (marks.clockSkew && doc.clockSkewMinutes !== null) labels.push(t('ledger.mark.clockSkew', { minutes: signed(doc.clockSkewMinutes) }));
  const simple = ['photoNotFromCamera', 'performedByAdmin', 'notBlind', 'cancelled', 'revised'] as const;
  for (const key of simple) if (marks[key]) labels.push(t(`ledger.mark.${key}`));
  return labels;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

function carrierText(doc: DocumentView, t: Translator): string | null {
  const c = doc.carrier;
  if (!c) return null;
  if ('workerName' in c) return c.workerName;
  if ('text' in c) return c.text;
  return t('ledger.document.carrierUnsigned', { reason: c.unsignedReason });
}

function Main({ doc, t, fmt, viewer, transfer }: { doc: DocumentView; t: Translator; fmt: Fmt; viewer: Actor; transfer: TransferRights }) {
  const marks = markLabels(doc, t, fmt);
  // Закупка (таск 05): автор до приёмки исправляет и отменяет, админ отменяет (§7); причина разницы с чеком — §8.
  const editable = doc.type === 'purchase' && (doc.status === 'ordered' || doc.status === 'in_transit');
  const mine = doc.author.userId === viewer.userId;
  const mismatch = doc.revisions.find((r) => r.revision === doc.revision)?.header?.totalMismatchReason ?? null;
  const carrier = carrierText(doc, t);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={doc.status} />
        {doc.kind && <span className="text-body text-ink-muted">{t(`common.docKind.${doc.kind}`)}</span>}
      </div>
      {editable && (mine || viewer.role === 'admin') && <PurchaseControls documentId={doc.id} canEdit={mine} canCancel />}
      {(transfer.canEdit || transfer.canCancel) && <TransferControls documentId={doc.id} number={doc.number} typeLabel={t(`common.docType.${doc.type}`)} canEdit={transfer.canEdit} canCancel={transfer.canCancel} />}
      {showsAct(doc, { seesMoney: seesMoney(viewer) }) && <PurchaseAct doc={doc} />}
      {marks.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {marks.map((m) => <li key={m}><Tag tone="warn">{m}</Tag></li>)}
        </ul>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-body">
        {doc.from && <Row label={t('ledger.document.from')}>{doc.from.name}</Row>}
        {doc.to && <Row label={t('ledger.document.to')}>{doc.to.name}</Row>}
        <Row label={t('ledger.document.author')}>{doc.author.name}</Row>
        {doc.worker && <Row label={t('ledger.document.worker')}>{doc.worker.name}</Row>}
        {carrier && <Row label={t('ledger.document.carrier')}>{carrier}</Row>}
        {doc.invoiceNumber && <Row label={t('ledger.document.invoiceNumber')}>{doc.invoiceNumber}</Row>}
        {doc.receiptTotal !== null && <Row label={t('ledger.document.receiptTotal')}>{fmt.money(doc.receiptTotal)}</Row>}
        {doc.noReceipt && <Row label={t('ledger.document.receiptTotal')}>{t('ledger.document.noReceipt')}</Row>}
        {mismatch && <Row label={t('purchasing.doc.totalMismatchReason')}>{mismatch}</Row>}
        {(doc.reasonText || doc.reasonCode) && <Row label={t('ledger.document.reason')}>{doc.reasonText ?? doc.reasonCode}</Row>}
        <Row label={t('ledger.document.createdAt')}>{fmt.at(doc.createdAt, true)}</Row>
      </dl>
      <section className="space-y-2">
        <h2 className="text-h2">{t('ledger.document.lines')}</h2>
        {doc.blind && <p className="rounded-control bg-grey-tag p-3 text-body text-grey-tag-text">{t('ledger.document.blindNote')}</p>}
        <Lines lines={doc.lines} t={t} fmt={fmt} />
      </section>
      {doc.photos.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-h2">{t('ledger.document.photos')}</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {doc.photos.map((p) => (
              <a key={p.fileId} href={`/api/files/${p.fileId}`} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element -- фото отдаёт маршрут с проверкой прав, оптимизатор Next его не проксирует */}
                <img src={`/api/files/${p.fileId}`} alt={t('ledger.document.photos')} loading="lazy" className="aspect-square w-full rounded-control border border-line object-cover" />
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Lines({ lines, t, fmt }: { lines: DocumentLineView[]; t: Translator; fmt: Fmt }) {
  return (
    <ul className="divide-y divide-line-divider rounded-card border border-line bg-white">
      {lines.map((line) => (
        <li key={line.id} className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-3 text-body">
          <span className="font-medium">{line.productName}</span>
          <span className="tabular-nums">
            {line.notReceived ? t('ledger.document.notReceived') : fmt.qty(line)}
            {line.pieces ? ` · ${line.pieces} ${t('common.unit.pcs')}` : ''}
            {line.pricePerUnit !== null && line.pricePerUnit !== undefined ? ` · ${t('ledger.document.price')} ${fmt.money(line.pricePerUnit)}` : ''}
            {line.orderedQty !== null && line.orderedQty !== undefined ? ` · ${t('ledger.document.ordered')} ${fmt.qty({ ...line, qty: line.orderedQty })}` : ''}
          </span>
          {line.overTaskReason && <span className="w-full text-peach-text">{t('purchasing.doc.overTaskReason', { reason: line.overTaskReason })}</span>}
        </li>
      ))}
    </ul>
  );
}

const HEADER_FIELDS = ['supplierId', 'toLocationId', 'invoiceNumber', 'receiptTotal', 'noReceipt', 'totalMismatchReason',
  'deliveryDate', 'deliveryNote'] as const;
type HeaderField = (typeof HEADER_FIELDS)[number];

function headerValue(doc: DocumentView, field: HeaderField, value: string | number | boolean | null, t: Translator, fmt: Fmt): string {
  if (value === null || value === '') return t('ledger.history.none');
  if (field === 'supplierId' || field === 'toLocationId') return doc.refNames[String(value)] ?? String(value);
  if (field === 'receiptTotal') return fmt.money(Number(value));
  if (typeof value === 'boolean') return t(value ? 'ledger.history.yes' : 'ledger.history.no');
  return String(value);
}

/** Что версия поменяла в шапке: прежнее → новое (из revisions[].header, то есть data.before следующей правки). */
function HeaderChanges({ doc, revision, t, fmt }: { doc: DocumentView; revision: number; t: Translator; fmt: Fmt }) {
  const before = doc.revisions.find((r) => r.revision === revision - 1)?.header;
  const after = doc.revisions.find((r) => r.revision === revision)?.header;
  if (!before || !after) return null;
  const changed = HEADER_FIELDS.filter((f) => before[f] !== after[f]);
  if (changed.length === 0) return null;
  return (
    <ul className="space-y-1 text-body">
      {changed.map((f) => (
        <li key={f}>{t('ledger.history.changed', { field: t(`ledger.history.field.${f}`), before: headerValue(doc, f, before[f], t, fmt),
          after: headerValue(doc, f, after[f], t, fmt) })}</li>
      ))}
    </ul>
  );
}

function eventLabel(kind: string, t: Translator): string {
  const key = `ledger.event.${kind}`;
  return t.has(key) ? t(key) : t('ledger.event.other');
}

function History({ doc, t, fmt }: { doc: DocumentView; t: Translator; fmt: Fmt }) {
  return (
    <div className="space-y-6">
      {doc.revisions.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-h2">{t('ledger.history.revisions')}</h2>
          {doc.revisions.map((r) => (
            <article key={r.revision} aria-label={t('ledger.history.revision', { revision: r.revision })} className="space-y-2">
              <h3 className="text-body font-semibold">{t('ledger.history.revision', { revision: r.revision })}</h3>
              <p className="text-body text-ink-muted">{t('ledger.history.by', { by: r.by, at: fmt.at(r.at, true) })}
                {r.revision > 1 ? ` · ${r.reason ?? t('ledger.history.noReason')}` : ''}</p>
              <HeaderChanges doc={doc} revision={r.revision} t={t} fmt={fmt} />
              <Lines lines={r.lines} t={t} fmt={fmt} />
            </article>
          ))}
        </section>
      )}
      <section className="space-y-2">
        <h2 className="text-h2">{t('ledger.history.events')}</h2>
        <ol className="divide-y divide-line-divider rounded-card border border-line bg-white">
          {doc.events.map((e, i) => (
            <li key={i} className="px-4 py-3 text-body">
              <span className="font-medium">{eventLabel(e.kind, t)}</span>
              {e.toStatus && ` · ${t(`common.docStatus.${e.toStatus}`)}`}
              <span className="block text-ink-muted">
                {[e.actorName, e.workerName, fmt.at(e.at, true)].filter(Boolean).join(' · ')}
              </span>
              {e.reason && <span className="block">{e.reason}</span>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
