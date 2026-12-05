import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { getSettings } from '@/domain/catalog';
import { type DocumentLineView, type DocumentView, getDocument } from '@/domain/ledger';
import type { Actor, Locale } from '@/domain/platform/types';
import { formatDateTime, formatMoney, formatQty } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { StatusBadge } from '@/ui/kit/StatusBadge';
import { TONE_CLASSES } from '@/ui/kit/tone';
import { showsAct } from '@/app/p/_doc/act';
import { PurchaseAct } from '@/app/p/_doc/PurchaseAct';
import { seesMoney } from '@/domain/ledger/access';
import { PurchaseControls } from '@/app/p/_doc/PurchaseControls';
import { type TransferRights, transferRights } from './correction';
import { ReceivingBlock } from './ReceivingBlock';
import { ShowInJournal } from '@/ui/dashboard/ShowInJournal';
import { TransferControls } from './TransferControls';

type Translator = Awaited<ReturnType<typeof getTranslations>>;
type Fmt = { at: (iso: string, withSeconds?: boolean) => string; money: (kopecks: number) => string; qty: (line: DocumentLineView) => string };
const HISTORY_TAB = 'history';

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

  return (
    <Screen titleKey="ledger.document.title" titleValues={{ type: t(`common.docType.${doc.type}`), number: doc.number }}>
      <nav className="mb-4 flex gap-2 border-b border-gray-200">
        <TabLink href={`/doc/${doc.id}`} active={!isHistory}>{t('ledger.document.tabMain')}</TabLink>
        <TabLink href={`/doc/${doc.id}?tab=${HISTORY_TAB}`} active={isHistory}>{t('ledger.document.tabHistory')}</TabLink>
      </nav>
      {ctx.actor.role === 'admin' && <div className="mb-4"><ShowInJournal locationId={doc.location.id} at={doc.createdAt} timeZone={settings.timezone} /></div>}
      {isHistory ? <History doc={doc} t={t} fmt={fmt} /> : <><Main doc={doc} t={t} fmt={fmt} viewer={ctx.actor} transfer={transferRights(ctx, doc)} /><ReceivingBlock ctx={ctx} doc={doc} /></>}
    </Screen>
  );
}

function TabLink({ href, active, children }: { href: string; active: boolean; children: ReactNode }) {
  return (
    <Link href={href} aria-current={active ? 'page' : undefined}
      className={`flex min-h-12 items-center px-3 text-base ${active ? 'border-b-2 border-gray-900 font-semibold' : 'text-gray-600'}`}>
      {children}
    </Link>
  );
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
      <dt className="text-gray-600">{label}</dt>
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
        {doc.kind && <span className="text-base text-gray-700">{t(`common.docKind.${doc.kind}`)}</span>}
      </div>
      {editable && (mine || viewer.role === 'admin') && <PurchaseControls documentId={doc.id} canEdit={mine} canCancel />}
      {(transfer.canEdit || transfer.canCancel) && <TransferControls documentId={doc.id} canEdit={transfer.canEdit} canCancel={transfer.canCancel} />}
      {showsAct(doc, { seesMoney: seesMoney(viewer) }) && <PurchaseAct doc={doc} />}
      {marks.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {marks.map((m) => <li key={m} className={`rounded-full border px-3 py-1 text-base ${TONE_CLASSES.warn}`}>{m}</li>)}
        </ul>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-base">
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
        <h2 className="text-lg font-semibold">{t('ledger.document.lines')}</h2>
        {doc.blind && <p className={`rounded-xl border p-3 text-base ${TONE_CLASSES.transit}`}>{t('ledger.document.blindNote')}</p>}
        <Lines lines={doc.lines} t={t} fmt={fmt} />
      </section>
      {doc.photos.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">{t('ledger.document.photos')}</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {doc.photos.map((p) => (
              <a key={p.fileId} href={`/api/files/${p.fileId}`} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element -- фото отдаёт маршрут с проверкой прав, оптимизатор Next его не проксирует */}
                <img src={`/api/files/${p.fileId}`} alt={t('ledger.document.photos')} loading="lazy" className="aspect-square w-full rounded-lg border border-gray-200 object-cover" />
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
    <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white">
      {lines.map((line) => (
        <li key={line.id} className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-3 text-base">
          <span className="font-medium">{line.productName}</span>
          <span className="tabular-nums">
            {line.notReceived ? t('ledger.document.notReceived') : fmt.qty(line)}
            {line.pieces ? ` · ${line.pieces} ${t('common.unit.pcs')}` : ''}
            {line.pricePerUnit !== null && line.pricePerUnit !== undefined ? ` · ${t('ledger.document.price')} ${fmt.money(line.pricePerUnit)}` : ''}
            {line.orderedQty !== null && line.orderedQty !== undefined ? ` · ${t('ledger.document.ordered')} ${fmt.qty({ ...line, qty: line.orderedQty })}` : ''}
          </span>
          {line.overTaskReason && <span className='w-full text-amber-800'>{t('purchasing.doc.overTaskReason', { reason: line.overTaskReason })}</span>}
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
    <ul className="space-y-1 text-base">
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
          <h2 className="text-lg font-semibold">{t('ledger.history.revisions')}</h2>
          {doc.revisions.map((r) => (
            <article key={r.revision} aria-label={t('ledger.history.revision', { revision: r.revision })} className="space-y-2">
              <h3 className="text-base font-semibold">{t('ledger.history.revision', { revision: r.revision })}</h3>
              <p className="text-base text-gray-700">{t('ledger.history.by', { by: r.by, at: fmt.at(r.at, true) })}
                {r.revision > 1 ? ` · ${r.reason ?? t('ledger.history.noReason')}` : ''}</p>
              <HeaderChanges doc={doc} revision={r.revision} t={t} fmt={fmt} />
              <Lines lines={r.lines} t={t} fmt={fmt} />
            </article>
          ))}
        </section>
      )}
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">{t('ledger.history.events')}</h2>
        <ol className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white">
          {doc.events.map((e, i) => (
            <li key={i} className="px-4 py-3 text-base">
              <span className="font-medium">{eventLabel(e.kind, t)}</span>
              {e.toStatus && ` · ${t(`common.docStatus.${e.toStatus}`)}`}
              <span className="block text-gray-700">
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
