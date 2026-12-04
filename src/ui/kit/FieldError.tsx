'use client';

import { useTranslations } from 'next-intl';

/** Ошибка под полем на языке пользователя (§13 «Неверный ввод»). */
export function FieldError({ messageKey }: { messageKey: string | null | undefined }) {
  const t = useTranslations();
  if (!messageKey) return null;
  return (
    <p role="alert" className="mt-1 text-base text-red-700">
      {t(messageKey)}
    </p>
  );
}
