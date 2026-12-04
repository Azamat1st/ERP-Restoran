'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { Result } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { commitImportAction } from './actions';

const PREVIEW_URL = '/a/directory/products/import/preview';
const TEMPLATE_URL = '/a/directory/products/import/template';
const PRODUCTS_HREF = '/a/directory/products';

/** Ошибка строки файла — как ImportError домена catalog (браузер не импортирует домен). */
type ImportError = { row: number; column: string; messageKey: string };
type Preview = { previewId: string; toCreate: number; toUpdate: number; errors: ImportError[] };

async function sendPreview(file: File): Promise<Result<Preview>> {
  const body = new FormData();
  body.append('file', file);
  const response = await fetch(PREVIEW_URL, { method: 'POST', body });
  return (await response.json()) as Result<Preview>;
}

/** Шаблон → файл → «Проверить файл» (создано N / обновлено M, ошибки по строке и колонке) → «Записать». */
export function ImportForm() {
  const t = useTranslations();
  const [file, setFile] = useState<File | null>(null);
  const [version, setVersion] = useState(0);
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">{t('import.page.title')}</h2>
      <a href={TEMPLATE_URL} download className={SECONDARY_BUTTON}>{t('import.page.template')}</a>
      <label className="block space-y-1 text-base">
        <span className="block text-gray-700">{t('import.page.file')}</span>
        <input type="file" accept=".xlsx,.csv" className="block min-h-12 w-full text-base"
          onChange={(e) => { setFile(e.target.files?.[0] ?? null); setVersion((v) => v + 1); }} />
      </label>
      {/* Новый файл — новая проверка: шаг пересоздаётся вместе с состоянием отправки. */}
      <CheckStep key={version} file={file} />
    </section>
  );
}

function CheckStep({ file }: { file: File | null }) {
  const t = useTranslations();
  const [preview, setPreview] = useState<Preview | null>(null);
  const send = useCallback(() => sendPreview(file as File), [file]);
  const check = useSubmit(send, { onDone: setPreview });
  return (
    <div className="space-y-3">
      <button type="button" disabled={!file || check.state.kind === 'sending'} onClick={() => void check.submit()} className={PRIMARY_BUTTON}>
        {t('import.page.check')}
      </button>
      <FormStatus state={check.state} onRetry={check.retry} />
      <FieldError messageKey={check.fieldError('file')} />
      {preview && <PreviewResult key={preview.previewId} preview={preview} />}
    </div>
  );
}

function PreviewResult({ preview }: { preview: Preview }) {
  const t = useTranslations();
  const send = useCallback(() => commitImportAction(preview.previewId), [preview.previewId]);
  const commit = useSubmit(send);
  const hasErrors = preview.errors.length > 0;
  if (commit.state.kind === 'done') {
    return (
      <div className="space-y-3 rounded-xl border border-green-300 bg-green-50 p-3">
        <p role="status" className="text-base font-semibold text-green-800">{t('import.page.done', commit.state.data)}</p>
        <Link href={PRODUCTS_HREF} className={SECONDARY_BUTTON}>{t('import.page.back')}</Link>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-base font-semibold">{t('import.page.summary', { toCreate: preview.toCreate, toUpdate: preview.toUpdate })}</p>
      {hasErrors ? <ErrorTable errors={preview.errors} /> : (
        <>
          <FormStatus state={commit.state} onRetry={commit.retry} />
          <button type="button" disabled={commit.state.kind === 'sending'} onClick={() => void commit.submit()} className={PRIMARY_BUTTON}>
            {t('import.page.commit')}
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
      <p className="text-base font-semibold text-red-700">{t('import.page.errors', { count: errors.length })}</p>
      <table className="w-full text-base" data-testid="import-errors">
        <thead>
          <tr className="text-left">
            <th scope="col" className="border-b border-gray-200 py-2 pr-2">{t('import.page.row')}</th>
            <th scope="col" className="border-b border-gray-200 py-2 pr-2">{t('import.page.column')}</th>
            <th scope="col" className="border-b border-gray-200 py-2">{t('import.page.problem')}</th>
          </tr>
        </thead>
        <tbody>
          {errors.map((e) => (
            <tr key={`${e.row}:${e.column}:${e.messageKey}`} className="align-top">
              <td className="border-b border-gray-100 py-2 pr-2">{e.row}</td>
              <td className="border-b border-gray-100 py-2 pr-2">{t(`import.col.${e.column}`)}</td>
              <td className="border-b border-gray-100 py-2 text-red-700">{t(e.messageKey)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-base text-gray-700">{t('import.error.hasErrors')}</p>
    </>
  );
}
