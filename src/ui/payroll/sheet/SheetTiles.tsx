import { KpiCard } from '@/ui/kit/KpiCard';
import type { SheetTiles as Tiles } from '@/domain/payroll/sheet/types';
import type { Tr } from './columns';

type Props = { tiles: Tiles; t: Tr; money: (kopecks: number) => string };

/** Плитки-итоги ведомости: у каждого вида роли свои, «Осталось выдать» — выделена. Число — то же, что на плитке главной. */
export function SheetTiles({ tiles, t, money }: Props) {
  const note = (text: string) => <p className="px-1 pt-1 text-small text-ink-muted">{text}</p>;
  const cell = (id: string, label: string, value: number, text?: string, variant: 'light' | 'mint' = 'light') => (
    <div key={id}>
      <KpiCard variant={variant} label={label} value={money(value)} testId={`sheet-tile-${id}`} />
      {text && note(text)}
    </div>
  );
  if (tiles.view === 'full') {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="sheet-tiles">
        {cell('accrued', t('sheet.tile.accrued'), tiles.accrued, t('sheet.tile.accruedNote', { counted: tiles.counted, total: tiles.total }))}
        {cell('advances', t('sheet.tile.advances'), tiles.advances, t('sheet.tile.advancesNote'))}
        {cell('paid', t('sheet.tile.paid'), tiles.paid, t('sheet.tile.paidNote'))}
        {cell('remaining', t('sheet.tile.remaining'), tiles.remaining, tiles.carry > 0 ? t('sheet.tile.carryNote', { amount: money(tiles.carry) }) : undefined, 'mint')}
      </div>
    );
  }
  if (tiles.view === 'official') {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" data-testid="sheet-tiles">
        {cell('cardPlanned', t('sheet.tile.cardPlanned'), tiles.cardPlanned)}
        {cell('cardPaid', t('sheet.tile.cardPaid'), tiles.cardPaid)}
        {cell('advancesCard', t('sheet.tile.advancesCard'), tiles.advancesCard)}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="sheet-tiles">
      {cell('advances', t('sheet.tile.advances'), tiles.advances)}
      {cell('remaining', t('sheet.tile.remaining'), tiles.remaining, t('sheet.tile.toPayNote', { count: tiles.total }), 'mint')}
    </div>
  );
}
