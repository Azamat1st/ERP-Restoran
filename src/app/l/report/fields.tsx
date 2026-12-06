'use client';

// Мелкие части формы смены: секция, выбор из вариантов, список, текст, фото. Только токены кита.
import { useTranslations } from 'next-intl';
import { type ChangeEvent, type ReactNode, useId, useState } from 'react';
import { type FileKind, MAX_PHOTO_BYTES } from '@/domain/files/types';
import type { Id } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { isLocalPhoto, localPhotos } from '@/offline/shift-photos';
import { type CapturedPhoto, PhotoCapture } from '@/ui/files/PhotoCapture';
import { isNetworkFailure } from '@/ui/kit/submit';
import { type ReceivingPhotoPurpose, uploadReceivingPhoto } from '@/ui/receiving/upload';

export const LABEL = 'block text-small font-semibold text-ink';

/** Секция формы: заголовок и карточка; `id` — якорь для «Что осталось заполнить». */
export function Section({ title, hint, id, children }: { title: string; hint?: string; id?: string; children: ReactNode }) {
  return (
    <section id={id} tabIndex={-1} className="space-y-3 rounded-card bg-white p-4">
      <div className="space-y-1">
        <h2 className="text-h2">{title}</h2>
        {hint && <p className="text-small text-ink-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** Якорь поля: сюда ведёт строка «Что осталось заполнить». */
export function Anchor({ id, children }: { id: string; children: ReactNode }) {
  return <div id={id} tabIndex={-1} className="space-y-2 scroll-mt-24 outline-none">{children}</div>;
}

export function Choice<T extends string>({ label, value, options, onChange }: { label?: string; value: T; options: readonly { id: T; label: string }[]; onChange: (id: T) => void }) {
  return (
    <div className="space-y-1">
      {label && <p className={LABEL}>{label}</p>}
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}
            className={`min-h-control rounded-control border px-4 text-body font-semibold ${o.id === value ? 'border-black bg-black text-white' : 'border-line-input bg-white text-ink'}`}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SelectField({ label, value, options, placeholder, onChange, errorKey, name }: { label: string; value: string | null; options: readonly { id: string; label: string }[];
  placeholder: string; onChange: (id: string | null) => void; errorKey?: string | null; name?: string }) {
  return (
    <div className="space-y-1">
      <label className={LABEL}>
        {label}
        <select name={name} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} aria-invalid={errorKey ? true : undefined} className={`${INPUT} mt-1`}>
          <option value="">{placeholder}</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      <FieldError messageKey={errorKey} />
    </div>
  );
}

export function TextField({ label, value, onChange, inputMode, name, maxLength }: { label: string; value: string; onChange: (value: string) => void;
  inputMode?: 'numeric' | 'text'; name?: string; maxLength?: number }) {
  return (
    <label className={`${LABEL} space-y-1`}>
      {label}
      <input name={name} value={value} inputMode={inputMode} maxLength={maxLength} autoComplete="off" onChange={(e) => onChange(e.target.value)} className={`${INPUT} mt-1`} />
    </label>
  );
}

/**
 * Фото или PDF чека и Z (R48): приложено — галочка и «Заменить» (файл живёт в черновике как id), нет — камера и «Выбрать PDF».
 * Что приложен PDF, слот помнит, пока он на экране; после перезагрузки черновика подпись общая — «приложено».
 */
export function PhotoSlot({ purpose, label, fileId, onUploaded, onRemoved }: { purpose: 'z_report' | 'receipt'; label: string; fileId: Id | null; onUploaded: (id: Id) => void; onRemoved: () => void }) {
  const t = useTranslations('cash.report');
  const tOffline = useTranslations('offline.shift');
  const [pdfId, setPdfId] = useState<Id | null>(null);
  if (fileId) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-control bg-mint p-3 text-mint-text" data-testid={`attached-${purpose}`}>
        <span className="text-body font-semibold">{t(fileId === pdfId ? 'pdfAttached' : 'photoAttached', { label })}{isLocalPhoto(fileId) && <span className="block text-small font-normal">{tOffline('photoSaved')}</span>}</span>
        <button type="button" onClick={onRemoved} className={SECONDARY_BUTTON}>{t('photoReplace')}</button>
      </div>
    );
  }
  const uploaded = (id: Id, kind: FileKind) => {
    setPdfId(kind === 'pdf' ? id : null);
    onUploaded(id);
  };
  return <ShiftPhotoField purpose={purpose} label={label} onUploaded={uploaded} onRemoved={onRemoved} />;
}

/**
 * Снимок или PDF чека и Z: со связью — в /api/photos сразу; без связи — в IndexedDB телефона под id "local:…", он уйдёт вместе со сменой (M.3.14).
 * Назначения «z_report» и «receipt» принимает /api/photos (у них же PDF, R48); тип приёмки их не перечисляет, а загрузка у них одна.
 */
function ShiftPhotoField({ purpose, label, onUploaded, onRemoved }: { purpose: 'z_report' | 'receipt'; label: string; onUploaded: (id: Id, kind: FileKind) => void; onRemoved: () => void }) {
  const t = useTranslations('receiving.ui.sheet');
  const tReport = useTranslations('cash.report');
  const pdfInputId = useId();
  const [failed, setFailed] = useState(false);
  /** Ключ отказа файла: больше 10 МБ — до отправки, «нужно фото или PDF» — ответ сервера. */
  const [fileError, setFileError] = useState<string | null>(null);
  const capture = async (photo: CapturedPhoto, kind: FileKind) => {
    setFailed(false);
    setFileError(null);
    try {
      if (!navigator.onLine) throw new TypeError('Failed to fetch');
      const result = await uploadReceivingPhoto(photo, purpose as ReceivingPhotoPurpose, crypto.randomUUID());
      if (!('crash' in result) && !result.ok && result.error.fields?.file) return setFileError(result.error.fields.file);
      if ('crash' in result || !result.ok) return setFailed(true);
      return onUploaded(result.data.fileId, kind);
    } catch (error) {
      if (!isNetworkFailure(error)) {
        console.error('shift photo upload failed', error);
        return setFailed(true);
      }
    }
    try {
      return onUploaded(await localPhotos.save(photo, purpose), kind);
    } catch (error) {
      console.error('shift photo local save failed', error);
      return setFailed(true);
    }
  };
  /** PDF приходит из почты или кассовой программы: без камеры и без сжатия; время — время файла. */
  const pickPdf = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > MAX_PHOTO_BYTES) return setFileError('files.tooLarge');
    void capture({ blob: file, exifTakenAt: null, fileModifiedAt: new Date(file.lastModified).toISOString() }, 'pdf');
  };
  return (
    <div className="space-y-2">
      <p className="text-body font-medium">{label}</p>
      <PhotoCapture purpose={purpose} onCaptured={(photo) => { void capture(photo, 'image'); }} onRemoved={() => { setFailed(false); onRemoved(); }} />
      <input id={pdfInputId} type="file" accept="application/pdf" className="sr-only" aria-label={tReport('pickPdf')} data-testid={`pdf-${purpose}`} onChange={pickPdf} />
      <div className="flex flex-wrap gap-2">
        <label htmlFor={pdfInputId} className={`${SECONDARY_BUTTON} cursor-pointer`}>{tReport('pickPdf')}</label>
      </div>
      <FieldError messageKey={fileError} />
      {failed && <p role="alert" className="text-body text-red-text">{t('photoFailed')}</p>}
    </div>
  );
}

/** Список строк с «Добавить» и «Убрать» у каждой. */
export function RowList({ addLabel, onAdd, children, empty }: { addLabel: string; onAdd: () => void; children: ReactNode; empty?: string }) {
  return (
    <div className="space-y-3">
      {empty && <p className="text-small text-ink-muted">{empty}</p>}
      {children}
      <button type="button" onClick={onAdd} className={`${SECONDARY_BUTTON} w-full`}>{addLabel}</button>
    </div>
  );
}

export function RowCard({ children, onRemove, removeLabel }: { children: ReactNode; onRemove: () => void; removeLabel: string }) {
  return (
    <div className="space-y-3 rounded-control border border-line p-3">
      {children}
      <button type="button" onClick={onRemove} className={`${SECONDARY_BUTTON} w-full`}>{removeLabel}</button>
    </div>
  );
}
