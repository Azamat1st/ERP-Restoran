'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { Id } from '@/domain/platform/types';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { setCustomerActiveAction } from './actions';

/** «Отключить» / «Включить»: отключённому не отгружают, история и долг остаются — действие обратимо. */
export function ActiveToggle({ id, isActive }: { id: Id; isActive: boolean }) {
  const t = useTranslations('sales.customers');
  const router = useRouter();
  const { state, submit, retry } = useSubmit(() => setCustomerActiveAction({ id, active: !isActive }), { onDone: () => router.refresh() });
  return (
    <div className="space-y-2">
      <FormStatus state={state} onRetry={retry} />
      <button type="button" className={`${SECONDARY_BUTTON} w-full`} disabled={state.kind === 'sending'} onClick={() => void submit()}>
        {isActive ? t('deactivate') : t('activate')}
      </button>
    </div>
  );
}
