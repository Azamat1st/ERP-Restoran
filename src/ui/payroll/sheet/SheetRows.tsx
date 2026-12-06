import type { Id } from '@/domain/platform/types';
import type { SheetGroup, SheetStatus } from '@/domain/payroll/sheet/types';
import { Tag } from '@/ui/kit/Tag';
import { columnsFor, headlineOf, type Money, type Tr } from './columns';
import { SheetStatusBar } from './SheetStatusBar';

const STATUS_TONE: Record<SheetStatus, 'neutral' | 'warn' | 'ok'> = { draft: 'neutral', checked: 'warn', approved: 'ok', paid: 'ok', closed: 'ok' };

type Props = {
  groups: readonly SheetGroup[];
  view: 'full' | 'official' | 'to_pay';
  month: string;
  t: Tr;
  money: Money;
  locationNames: ReadonlyMap<Id, string>;
  /** Кнопки статуса: только учредитель и гл. бухгалтер. */
  actor?: { canCheck: boolean; canApprove: boolean };
};

/** Ведомость по точкам: на компьютере — таблица как на доске, на телефоне — карточки (раскрываются «Подробнее»). */
export function SheetRows({ groups, view, month, t, money, locationNames, actor }: Props) {
  const cols = columnsFor(view, t, money, view === 'full' ? (id) => `/a/payroll/slip/${id}?month=${month}` : undefined);
  const detail = cols.filter((c) => c.key !== 'employee');
  return (
    <div className="space-y-6">
      {groups.map((g) => {
        const name = g.locationId ? locationNames.get(g.locationId) ?? '' : t('sheet.office');
        const total = g.tiles.view === 'official' ? g.tiles.cardPlanned : g.tiles.remaining;
        return (
          <section key={g.locationId ?? 'office'} className="space-y-3" data-testid="sheet-group" data-place={g.locationId ?? 'office'}>
            <header className="flex flex-wrap items-center gap-2">
              <h3 className="text-h2 font-semibold">{name}</h3>
              <Tag tone={STATUS_TONE[g.status]}>{t(`sheet.status.${g.status}`)}</Tag>
              <span className="ml-auto text-body font-semibold tabular-nums" data-testid="sheet-group-total">{t('sheet.total')}: {money(total)}</span>
            </header>
            {actor && <SheetStatusBar locationId={g.locationId} month={month} status={g.status} revision={g.revision} canCheck={actor.canCheck} canApprove={actor.canApprove} canClose={actor.canCheck} />}
            <div className="hidden overflow-x-auto rounded-card bg-white lg:block">
              <table className="w-full text-left text-body">
                <thead><tr className="border-b border-line text-small text-ink-muted">{cols.map((c) => <th key={c.key} className="px-4 py-3 font-semibold">{c.head}</th>)}</tr></thead>
                <tbody>
                  {g.rows.map((r) => (
                    <tr key={r.employeeId} className="border-b border-line align-top last:border-0" data-testid="sheet-row">
                      {cols.map((c) => <td key={c.key} className="px-4 py-3 tabular-nums">{c.render(r)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="space-y-3 lg:hidden">
              {g.rows.map((r) => (
                <li key={r.employeeId} className="rounded-card bg-white p-4" data-testid="sheet-card">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><p className="truncate text-body font-semibold">{r.fullName}</p><p className="truncate text-small text-ink-muted">{r.position}</p></div>
                    <p className="text-h2 font-semibold tabular-nums" data-testid="sheet-card-headline">{headlineOf(r, money)}</p>
                  </div>
                  <details className="mt-2">
                    <summary className="min-h-tap cursor-pointer py-2 text-small font-semibold text-ink-muted">{t('sheet.row.details')}</summary>
                    <dl className="space-y-2">
                      {detail.map((c) => <div key={c.key} className="flex justify-between gap-3 text-small"><dt className="text-ink-muted">{c.head}</dt><dd className="text-right tabular-nums">{c.render(r)}</dd></div>)}
                    </dl>
                  </details>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
