import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { SECONDARY_BUTTON } from './tone';

/** Пустой список: «Сегодня задач нет» и, если нужно, кнопка. */
export function EmptyState({ titleKey, actionHref, actionLabelKey }: { titleKey: string; actionHref?: string; actionLabelKey?: string }) {
  const t = useTranslations();
  return (
    <div className="flex flex-col items-center gap-4 py-10 text-center">
      <p className="text-body text-ink-muted">{t(titleKey)}</p>
      {actionHref && actionLabelKey && (
        <Link href={actionHref} className={SECONDARY_BUTTON}>
          {t(actionLabelKey)}
        </Link>
      )}
    </div>
  );
}
