'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { cancelTransferAction } from './actions';

/** На /doc/[id] отгрузки или возврата: «Исправить» → форма исправления, «Отменить» с причиной (только до приёмки). Кто что видит — transferRights. */
export function TransferControls({ documentId, canEdit, canCancel }: { documentId: Id; canEdit: boolean; canCancel: boolean }) {
  const t = useTranslations('movement.doc');
  const tr = useTranslations();
  const router = useRouter();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function cancel() {
    if (!reason.trim()) return setError(t('reasonRequired'));
    setBusy(true);
    const r = await cancelTransferAction({ documentId, reason: reason.trim() });
    setBusy(false);
    if ('crash' in r) return setError(tr('errors.internal', { code: r.crash.requestId }));
    if (!r.ok) return setError(tr(r.error.fields?.reason ?? r.error.messageKey));
    setCancelling(false);
    router.refresh();
  }

  return (
    <div className="space-y-2 print:hidden">
      <div className="flex flex-wrap gap-2">
        {canEdit && <Link href={`/doc/${documentId}/correct`} className={SECONDARY_BUTTON}>{t('correct')}</Link>}
        {canCancel && !cancelling && <button type="button" className={SECONDARY_BUTTON} onClick={() => setCancelling(true)}>{t('cancel')}</button>}
      </div>
      {cancelling && (
        <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-3">
          <label className="block text-base font-medium">{t('cancelReason')}
            <input name="cancelReason" className={INPUT} value={reason} onChange={(e) => { setReason(e.target.value); setError(null); }} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={() => void cancel()}>{t('cancelConfirm')}</button>
            <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => setCancelling(false)}>{t('cancelBack')}</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-base text-red-700">{error}</p>}
    </div>
  );
}
