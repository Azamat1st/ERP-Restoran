'use client';

import { useTranslations } from 'next-intl';
import { type ChangeEvent, useEffect, useId, useRef, useState } from 'react';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { type CapturedPhoto, preparePhoto } from './prepare';

export type { CapturedPhoto };

type Props = {
  /** Назначение снимка (receipt, invoice, goods, scale, damage, suggestion) — хост передаёт его в /api/photos или в очередь. */
  purpose: string;
  /** camera — сразу камера (§14 «Только камерой»); any — камера или галерея (предложения). */
  mode?: 'camera' | 'any';
  onCaptured: (photo: CapturedPhoto) => void;
  onRemoved?: () => void;
};

/** Снимок с камеры: время снимка (EXIF, иначе файла), сжатие до 1600 px, превью, «Переснять» и «Убрать фото». */
export function PhotoCapture({ purpose, mode = 'camera', onCaptured, onRemoved }: Props) {
  const t = useTranslations('files.capture');
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const photo = await preparePhoto(file);
      setPreview(URL.createObjectURL(photo.blob));
      onCaptured(photo);
    } finally {
      setBusy(false);
    }
  }

  function remove() {
    setPreview(null);
    onRemoved?.();
  }

  const pickLabel = mode === 'camera' ? t('takePhoto') : t('chooseFile');
  return (
    <div className="space-y-2" data-purpose={purpose}>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept="image/*"
        capture={mode === 'camera' ? 'environment' : undefined}
        className="sr-only"
        aria-label={pickLabel}
        onChange={(event) => void onChange(event)}
        disabled={busy}
      />
      {preview && (
        // eslint-disable-next-line @next/next/no-img-element -- локальный blob: URL, оптимизатор Next не нужен
        <img src={preview} alt={pickLabel} className="max-h-64 rounded-xl border border-gray-200 object-contain" />
      )}
      {busy && <p role="status" className="text-base text-gray-700">{t('processing')}</p>}
      <div className="flex flex-wrap gap-2">
        <label htmlFor={inputId} className={`${SECONDARY_BUTTON} cursor-pointer`}>{preview ? t('retake') : pickLabel}</label>
        {preview && <button type="button" className={SECONDARY_BUTTON} onClick={remove}>{t('remove')}</button>}
      </div>
    </div>
  );
}
