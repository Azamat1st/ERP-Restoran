import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { Id } from '@/domain/platform/types';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { CancelControl } from './CancelControl';

/** На /doc/[id] отгрузки или возврата: «Исправить» → форма исправления; «Отменить» — единая отмена с причиной (только до приёмки). Кто что видит — transferRights. */
export async function TransferControls({ documentId, number, typeLabel, canEdit, canCancel }: {
  documentId: Id; number: number | string; typeLabel: string; canEdit: boolean; canCancel: boolean;
}) {
  const t = await getTranslations('movement.doc');
  return (
    <div className="space-y-3 print:hidden">
      {canEdit && <Link href={`/doc/${documentId}/correct`} className={`${SECONDARY_BUTTON} w-full`}>{t('correct')}</Link>}
      {canCancel && <CancelControl documentId={documentId} kind="transfer" number={number} typeLabel={typeLabel} reasonRequired />}
    </div>
  );
}
