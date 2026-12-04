import { useTranslations } from 'next-intl';
import type { DocStatus, RequestStatus, TaskStatus } from '@/domain/platform/types';
import type { ALERT_STATUSES, DISCREPANCY_STATUSES, SUGGESTION_STATUSES } from '@/domain/platform/types';
import { TONE_CLASSES, type Tone } from './tone';

type StatusKind = 'doc' | 'request' | 'task' | 'alert' | 'discrepancy' | 'suggestion';
type AlertStatus = (typeof ALERT_STATUSES)[number];
type DiscrepancyStatus = (typeof DISCREPANCY_STATUSES)[number];
type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];
type AnyStatus = DocStatus | RequestStatus | TaskStatus | AlertStatus | DiscrepancyStatus | SuggestionStatus;

const DOC_TONES: Record<DocStatus | RequestStatus | TaskStatus, Tone> = {
  ordered: 'transit', in_transit: 'transit', submitted: 'transit', open: 'transit', in_progress: 'transit',
  received: 'ok', done: 'ok', posted: 'ok', finished: 'ok',
  received_with_discrepancy: 'bad', awaiting_invoice: 'warn', counting: 'warn', closed: 'neutral', cancelled: 'neutral',
};

// Цвет по смыслу (§13): открытая тревога и расхождение — красное (ждут решения), «ждёт объяснения» — жёлтое, решено — зелёное.
const TONES: Record<StatusKind, Partial<Record<AnyStatus, Tone>>> = {
  doc: DOC_TONES, request: DOC_TONES, task: DOC_TONES,
  alert: { open: 'bad', waiting_explanation: 'warn', resolved: 'ok', auto_closed: 'neutral' },
  discrepancy: { open: 'bad', resolved: 'ok', superseded: 'neutral' },
  suggestion: { new: 'transit', accepted: 'ok', rejected: 'neutral' },
};

const NAMESPACE: Record<StatusKind, string> = {
  doc: 'docStatus', request: 'requestStatus', task: 'taskStatus', alert: 'alertStatus', discrepancy: 'discrepancyStatus', suggestion: 'suggestionStatus',
};

/** Плашка статуса с цветом смысла: документы, заявки, задачи, тревоги, расхождения, предложения. */
export function StatusBadge({ status, kind = 'doc' }: { status: AnyStatus; kind?: StatusKind }) {
  const t = useTranslations('common');
  return (
    <span className={`inline-flex min-h-7 items-center rounded-full border px-3 text-base font-medium ${TONE_CLASSES[TONES[kind][status] ?? 'neutral']}`}>
      {t(`${NAMESPACE[kind]}.${status}`)}
    </span>
  );
}
