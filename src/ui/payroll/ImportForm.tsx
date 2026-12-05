'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { ImportPreview } from '@/domain/payroll';
import type { Id } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { commitImportAction, previewImportAction } from './actions';

/** Загрузка сотрудников из Excel или CSV: предпросмотр без записи, затем подтверждение (M-71). */
export function ImportForm({ legalEntities, backHref }: { legalEntities: { id: Id; name: string }[]; backHref: string }) {
  const t = useTranslations('payroll.screen.import');
  const tAll = useTranslations();
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [employer, setEmployer] = useState('');
  const check = useSubmit(() => {
    const form = new FormData();
    const file = fileRef.current?.files?.[0];
    if (file) form.set('file', file);
    return previewImportAction(form);
  }, { onDone: setPreview });
  const hasOfficial = preview?.rows.some((r) => r.employment === 'official') ?? false;
  const commit = useSubmit((idempotencyKey) => commitImportAction({ idempotencyKey, employerLegalEntityId: employer || null, rows: preview?.rows ?? [] }),
    { onDone: () => router.refresh() });
  const ready = preview !== null && preview.errors.length === 0 && preview.rows.length > 0;
  return (
    <Screen titleKey="payroll.screen.importTitle" backHref={backHref}>
      <div className="space-y-4">
        <p className="text-body text-ink-muted">{t('intro')}</p>
        <a href="/a/payroll/import/template" className={SECONDARY_BUTTON} download>{t('template')}</a>
        <FormStatus state={check.state} onRetry={check.retry} />
        <label className="block space-y-1">
          <span className="text-small font-semibold">{t('file')}</span>
          <input ref={fileRef} type="file" name="file" accept=".xlsx,.csv" className={INPUT} onChange={() => setPreview(null)} />
          <FieldError messageKey={check.fieldError('file')} />
        </label>
        <button type="button" className={SECONDARY_BUTTON} disabled={check.state.kind === 'sending'} onClick={() => void check.submit()}>{t('check')}</button>
        {preview && (
          <section className="space-y-3" aria-live="polite">
            <p className="text-body font-semibold">{t('rows', { count: preview.rows.length, total: preview.total })}</p>
            {preview.errors.length > 0 && (
              <div className="space-y-2">
                <p className="text-body font-semibold">{t('errors')}</p>
                <ul className="space-y-1" data-testid="import-errors">
                  {preview.errors.map((e, i) => (
                    <li key={i} className="text-small text-red-text">{t('errorRow', { row: e.row, column: e.column })}: {tAll(e.messageKey)}</li>
                  ))}
                </ul>
                <p className="text-small text-ink-muted">{t('fixFirst')}</p>
              </div>
            )}
            {preview.errors.length === 0 && preview.rows.length === 0 && <p className="text-body text-ink-muted">{t('noRows')}</p>}
            {ready && hasOfficial && (
              <label className="block space-y-1">
                <span className="text-small font-semibold">{t('employer')}</span>
                <select className={INPUT} value={employer} onChange={(e) => setEmployer(e.target.value)}>
                  <option value="" />
                  {legalEntities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              </label>
            )}
            {ready && (
              <>
                <FormStatus state={commit.state} onRetry={commit.retry} />
                <button type="button" className={PRIMARY_BUTTON} disabled={commit.state.kind === 'sending' || commit.state.kind === 'done'} onClick={() => void commit.submit()}>
                  {t('commit', { count: preview.rows.length })}
                </button>
              </>
            )}
            {commit.state.kind === 'done' && (
              <p role="status" className="text-body">
                {t('resultCreated', { created: commit.state.data.created })}
                {commit.state.data.failed.length > 0 && ` · ${t('resultFailed', { failed: commit.state.data.failed.length })}`}
              </p>
            )}
          </section>
        )}
      </div>
    </Screen>
  );
}
