import Link from 'next/link';
import { SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';

type ListErrorProps = { message: string; resetHref: string; resetLabel: string };

/** Список не загрузился (например, испорченный курсор в адресе): причина и путь к началу списка, а не «пусто». */
export function ListError({ message, resetHref, resetLabel }: ListErrorProps) {
  return (
    <div role="alert" className={`flex flex-col gap-3 rounded-card border p-3 text-body ${TONE_CLASSES.bad}`}>
      <p>{message}</p>
      <Link href={resetHref} className={SECONDARY_BUTTON}>{resetLabel}</Link>
    </div>
  );
}
