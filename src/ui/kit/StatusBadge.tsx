import { useTranslations } from 'next-intl';
import type { DocStatus, RequestStatus, TaskStatus } from '@/domain/platform/types';
import { TONE_CLASSES, type Tone } from './tone';

type StatusKind = 'doc' | 'request' | 'task';
type AnyStatus = DocStatus | RequestStatus | TaskStatus;

const TONE_BY_STATUS: Record<AnyStatus, Tone> = {
  ordered: 'transit',
  in_transit: 'transit',
  submitted: 'transit',
  open: 'transit',
  in_progress: 'transit',
  received: 'ok',
  done: 'ok',
  posted: 'ok',
  finished: 'ok',
  received_with_discrepancy: 'bad',
  awaiting_invoice: 'warn',
  counting: 'warn',
  closed: 'neutral',
  cancelled: 'neutral',
};

const NAMESPACE: Record<StatusKind, string> = { doc: 'docStatus', request: 'requestStatus', task: 'taskStatus' };

/** Плашка статуса с цветом смысла. */
export function StatusBadge({ status, kind = 'doc' }: { status: AnyStatus; kind?: StatusKind }) {
  const t = useTranslations('common');
  return (
    <span className={`inline-flex min-h-7 items-center rounded-full border px-3 text-base font-medium ${TONE_CLASSES[TONE_BY_STATUS[status]]}`}>
      {t(`${NAMESPACE[kind]}.${status}`)}
    </span>
  );
}
