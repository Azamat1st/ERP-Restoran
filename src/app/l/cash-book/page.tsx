import { getCashBook } from '@/domain/cash';
import { BookList } from '@/app/cash/BookList';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';

/** Книга кассы точки (управляющий): остаток по книге и движения — выручка, расходы, снятия. Работает и «за точку» у админа. */
export default async function PointCashBookPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const book = await getCashBook(ctx, { scope: 'point' });
  if (!book.ok) return <NoAccess />;
  return <Screen titleKey="transfers.book.title"><BookList balance={book.data.balance} rows={book.data.rows} /></Screen>;
}
