import { getCashBook } from '@/domain/cash';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { BookList } from '../BookList';

/** Книга денег менеджера кассы: остаток «на руках» и все движения (снятия, сдачи, расходы). */
export default async function CashBookPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const book = await getCashBook(ctx, { scope: 'manager' });
  if (!book.ok) return <NoAccess />;
  return <Screen titleKey="transfers.book.title"><BookList balance={book.data.balance} rows={book.data.rows} /></Screen>;
}
