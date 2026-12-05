'use client';

import { useTranslations } from 'next-intl';
import { Icon } from './Icon';

/** Ошибка под полем на языке пользователя (§13 «Неверный ввод»). */
export function FieldError({ messageKey }: { messageKey: string | null | undefined }) {
  const t = useTranslations();
  if (!messageKey) return null;
  return (
    <p role="alert" className="mt-1 flex items-start gap-1.5 text-small font-medium text-red-text">
      <Icon name="circle-alert" size={16} className="mt-0.5 shrink-0" />
      {t(messageKey)}
    </p>
  );
}
