'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { Result } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';

const RUN_URL = '/a/money/import/run';
const TEMPLATE_URL = '/a/money/import/template';

/** Форма ответа домена `importMoneyRefs` (браузер не импортирует домен). */
type ImportError = { row: number; column: string; messageKey: string };
type Summary = { toCreate: number; toSkip: number; created: number; errors: ImportError[] };

async function sendFile(kind: string, file: File, commit: boolean): Promise<Result<Summary>> {
  const body = new FormData();
  body.append('kind', kind);
  body.append('file', file);
  if (commit) body.append('commit', '1');
  const response = await fetch(RUN_URL, { method: 'POST', body });
  return (await response.json()) as Result<Summary>;
}

/** Шаблон → файл → «Проверить файл» (сколько создастся, ошибки по строке и колонке) → «Записать» (тот же файл ещё раз). */
export function ImportRefsForm({ kind }: { kind: string }) {
  const t = useTranslations();
  const [file, setFile] = useState<File | null>(null);
  const [version, setVersion] = useState(0);
  return (
    <section className="space-y-4">
      <a href={`${TEMPLATE_URL}?kind=${kind}`} download className={SECONDARY_BUTTON}>{t('money.refs.import.page.template')}</a>
      <label className="block space-y-1 text-body">
        <span className="block text-ink-muted">{t('money.refs.import.page.file')}</span>
        <input type="file" accept=".xlsx,.csv" data-testid="import-file" className="block min-h-control w-full text-input"
          onChange={(e) => { setFile(e.target.files?.[0] ?? null); setVersion((v) => v + 1); }} />
      </label>
      {/* Новый файл — новая проверка: шаг пересоздаётся вместе с состоянием отправки. */}
      <CheckStep key={version} kind={kind} file={file} />
    </section>
  );
}

function CheckStep({ kind, file }: { kind: string; file: File | null }) {
  const t = useTranslations();
  const [summary, setSummary] = useState<Summary | null>(null);
  const send = useCallback(() => sendFile(kind, file as File, false), [kind, file]);
  const check = useSubmit(send, { onDone: setSummary });
  return (
    <div className="space-y-3">
      <button type="button" disabled={!file || check.state.kind === 'sending'} onClick={() => void check.submit()} className={PRIMARY_BUTTON}>
        {t('money.refs.import.page.check')}
      </button>
      <FormStatus state={check.state} onRetry={check.retry} />
      <FieldError messageKey={check.fieldError('file')} />
      {summary && file && <PreviewResult kind={kind} file={file} summary={summary} />}
    </div>
  );
}

function PreviewResult({ kind, file, summary }: { kind: string; file: File; summary: Summary }) {
  const t = useTranslations();
  const send = useCallback(() => sendFile(kind, file, true), [kind, file]);
  const commit = useSubmit(send);
  if (commit.state.kind === 'done') {
    const done = commit.state.data;
    return done.errors.length > 0 ? (
      <div className="space-y-3">
        <p role="status" className="text-body font-semibold">{t('money.refs.import.page.done', { created: done.created })}</p>
        <ErrorTable errors={done.errors} />
        <p className="text-body text-ink-muted">{t('money.refs.import.page.partial')}</p>
      </div>
    ) : (
      <p role="status" data-testid="import-done" className="rounded-card bg-mint p-4 text-body font-semibold text-mint-text">
        {t('money.refs.import.page.done', { created: done.created })}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-body font-semibold">{t('money.refs.import.page.summary', { toCreate: summary.toCreate, toSkip: summary.toSkip })}</p>
      {summary.errors.length > 0 ? <><ErrorTable errors={summary.errors} /><p className="text-body text-ink-muted">{t('money.refs.import.page.fixHint')}</p></> : (
        <>
          <FormStatus state={commit.state} onRetry={commit.retry} />
          <button type="button" disabled={commit.state.kind === 'sending'} onClick={() => void commit.submit()} className={PRIMARY_BUTTON}>
            {t('money.refs.import.page.commit')}
          </button>
        </>
      )}
    </div>
  );
}

function ErrorTable({ errors }: { errors: ImportError[] }) {
  const t = useTranslations();
  return (
    <>
      <p className="text-body font-semibold text-red-text">{t('money.refs.import.page.errors', { count: errors.length })}</p>
      <ul data-testid="import-errors" className="space-y-2">
        {errors.map((e) => (
          <li key={`${e.row}:${e.column}:${e.messageKey}`} className="rounded-card bg-white p-3 text-body">
            <span className="font-semibold">{t('money.refs.import.page.row')} {e.row}</span>
            <span className="text-ink-muted"> · {t(`money.refs.import.col.${e.column}`)}</span>
            <span className="block text-red-text">{t(e.messageKey)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
