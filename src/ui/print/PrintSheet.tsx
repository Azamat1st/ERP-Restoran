import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { PrintButton } from './PrintButton';
import { qrDataUrl } from './qr';

export type PrintColumn = { key: string; label: string; align?: 'left' | 'right' };
export type PrintTable = { columns: readonly PrintColumn[]; rows: readonly Record<string, string>[]; footer?: Record<string, string> };
export type PrintSignature = { label: string; name?: string };

export type PrintSheetProps = {
  /** «Акт приёма наличных». */
  title: string;
  /** «№ 12» — номер уже с подписью. */
  numberLabel: string;
  /** Дата и время документа — строкой, формат считает экран (`formatDateTime`). */
  dateLabel: string;
  /** Строки «ключ — значение» под шапкой. */
  meta?: readonly { label: string; value: string }[];
  table?: PrintTable;
  /** Любой блок между таблицей и подписями (примечание, итоговая строка). */
  children?: ReactNode;
  signatures: readonly PrintSignature[];
  /** Абсолютная ссылка на карточку документа — уходит в QR. */
  qrUrl: string;
  /** Куда ведёт «Назад» (не печатается). */
  backHref?: string;
};

const PAGE_CSS = '@page { size: A4 portrait; margin: 12mm; } @media print { body { background: #fff !important; } nav, header, aside { display: none !important; } }';

/**
 * Каркас печати A4 (M.3.13): шапка → строки → таблица → подписи → QR. Серверный компонент: подписи берутся из словаря `print`,
 * остальные тексты приходят уже переведёнными. Кнопки «Печать» и «Назад» при печати скрыты. Используют акты передач, отчёт дня и ведомость.
 */
export async function PrintSheet({ title, numberLabel, dateLabel, meta = [], table, children, signatures, qrUrl, backHref }: PrintSheetProps) {
  const [t, qr] = await Promise.all([getTranslations('print'), qrDataUrl(qrUrl)]);
  return (
    <main className="mx-auto max-w-[210mm] bg-white p-6 text-ink print:p-0" data-testid="print-sheet">
      <style>{PAGE_CSS}</style>
      <PrintButton backHref={backHref} />
      <header className="flex items-start justify-between gap-4 border-b border-line pb-3">
        <div>
          <h1 className="text-h1">{title}</h1>
          <p className="text-body text-ink-muted">{numberLabel} · {dateLabel}</p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- data-адрес QR, оптимизировать нечего */}
        <img src={qr} alt={t('qrAlt')} width={96} height={96} className="shrink-0" />
      </header>
      {meta.length > 0 && (
        <dl className="mt-4 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-body">
          {meta.map((m) => (<div key={m.label} className="contents"><dt className="text-ink-muted">{m.label}</dt><dd className="font-semibold">{m.value}</dd></div>))}
        </dl>
      )}
      {table && (
        <table className="mt-4 w-full border-collapse text-body" data-testid="print-table">
          <thead>
            <tr>{table.columns.map((c) => <th key={c.key} className={`border-b border-line py-1 text-small font-semibold text-ink-muted ${c.align === 'right' ? 'text-right' : 'text-left'}`}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {table.rows.map((row, i) => (<tr key={i}>{table.columns.map((c) => <td key={c.key} className={`border-b border-line py-1 tabular-nums ${c.align === 'right' ? 'text-right' : ''}`}>{row[c.key] ?? ''}</td>)}</tr>))}
          </tbody>
          {table.footer && (
            <tfoot>
              <tr>{table.columns.map((c) => <td key={c.key} className={`py-1 font-semibold tabular-nums ${c.align === 'right' ? 'text-right' : ''}`}>{table.footer?.[c.key] ?? ''}</td>)}</tr>
            </tfoot>
          )}
        </table>
      )}
      {children && <div className="mt-4 text-body">{children}</div>}
      <section className="mt-10 grid grid-cols-2 gap-x-10 gap-y-8" data-testid="print-signatures">
        {signatures.map((s) => (
          <div key={s.label}>
            <div className="h-8 border-b border-ink" />
            <p className="mt-1 text-small text-ink-muted">{s.label}{s.name ? `: ${s.name}` : ''} · {t('signature')}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
