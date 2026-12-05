import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { MoneyImportKind } from '@/domain/money';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';

/** Вход в «Загрузить из Excel» с экрана справочника: сразу на нужный вид. Показывает тот, у кого есть право на вид. */
export async function ImportLink({ kind }: { kind: MoneyImportKind }) {
  const t = await getTranslations();
  return <Link href={`/a/money/import?kind=${kind}`} className={`${SECONDARY_BUTTON} mb-3`}>{t('money.refs.import.page.open')}</Link>;
}
