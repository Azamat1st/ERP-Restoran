'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { type CapturedPhoto, PhotoCapture } from '@/ui/files/PhotoCapture';
import { type ReceivingPhotoPurpose, uploadReceivingPhoto } from './upload';

/** Снимок для приёмки: камера → загрузка → id файла наверх; не загрузилось — видимая ошибка, снимок можно повторить. */
export function PhotoField({ purpose, label, onUploaded, onRemoved }: {
  purpose: ReceivingPhotoPurpose; label: string; onUploaded: (fileId: string) => void; onRemoved: () => void }) {
  const t = useTranslations('receiving.ui.sheet');
  const [failed, setFailed] = useState(false);
  const capture = async (photo: CapturedPhoto) => {
    setFailed(false);
    try {
      const result = await uploadReceivingPhoto(photo, purpose, crypto.randomUUID());
      if (result.ok) onUploaded(result.data.fileId);
      else setFailed(true);
    } catch (error) {
      console.error('receiving photo upload failed', error);
      setFailed(true);
    }
  };
  return (
    <div className="space-y-1">
      <p className="text-body font-medium">{label}</p>
      <PhotoCapture purpose={purpose} onCaptured={capture} onRemoved={() => { setFailed(false); onRemoved(); }} />
      {failed && <p role="alert" className="text-body text-red-text">{t('photoFailed')}</p>}
    </div>
  );
}
