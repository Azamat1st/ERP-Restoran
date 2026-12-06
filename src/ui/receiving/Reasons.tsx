'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useId, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { type Comparison, type ComparisonLine, DISCREPANCY_REASONS, type DiscrepancyReason } from '@/domain/receiving/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Pill } from '@/ui/kit/Pill';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON } from '@/ui/kit/tone';
import { setDiscrepancyReasonsAction } from './actions';

// R31: причина расхождения из короткого списка — после сравнения, не во время слепого счёта. Чипы есть, только если домен
// разрешил (`canSetReasons`: расхождение открыто, строки не под маской D06, точка своя или учредитель).

const MAX_COMMENT = 500;

export type ReasonDraft = {
  editable: boolean;
  chosen: Record<Id, DiscrepancyReason>;
  pick: (productId: Id, code: DiscrepancyReason) => void;
  comment: string;
  setComment: (value: string) => void;
};

/** Выбор причин на экране: начинается с сохранённых, сохраняется кнопкой «Сохранить причины». */
export function useReasonDraft(comparison: Comparison): ReasonDraft {
  const [chosen, setChosen] = useState<Record<Id, DiscrepancyReason>>(() => ({ ...(comparison.reasons?.lines ?? {}) }));
  const [comment, setComment] = useState(comparison.reasons?.comment ?? '');
  const pick = useCallback((productId: Id, code: DiscrepancyReason) => setChosen((all) => ({ ...all, [productId]: code })), []);
  return { editable: comparison.canSetReasons, chosen, pick, comment, setComment };
}

/** Под строкой вне допуска: чипы (можно выбрать) или выбранная причина (только смотреть). */
export function LineReason({ line, draft }: { line: ComparisonLine; draft: ReasonDraft }) {
  const t = useTranslations('receiving');
  const current = draft.chosen[line.productId];
  if (!draft.editable) {
    return current ? <p className="mt-2 text-body">{t('ui.reasons.chosen', { reason: t(`reason.${current}`) })}</p> : null;
  }
  return (
    <fieldset className="mt-3">
      <legend className="mb-2 text-small font-semibold">{t('ui.reasons.legend')}</legend>
      <div className="flex flex-wrap gap-2">
        {DISCREPANCY_REASONS.map((code) => (
          <Pill key={code} selected={current === code} className="border border-line-input" onClick={() => draft.pick(line.productId, code)}>
            {t(`reason.${code}`)}
          </Pill>
        ))}
      </div>
      {!current && <p className="mt-2 text-small font-semibold">{t('ui.reasons.pick')}</p>}
    </fieldset>
  );
}

/** Под списком: комментарий (только при «Другое», обязателен) и «Сохранить причины»; у смотрящего — только сохранённый комментарий. */
export function ReasonsFooter({ comparison, draft }: { comparison: Comparison; draft: ReasonDraft }) {
  const t = useTranslations('receiving.ui.reasons');
  const commentId = useId();
  const out = comparison.lines.filter((l) => !l.withinTolerance && draft.chosen[l.productId]);
  const needsComment = out.some((l) => draft.chosen[l.productId] === 'other');
  // Ключ повтора не нужен: тот же набор причин домен повторно не пишет.
  const send = () => setDiscrepancyReasonsAction({ discrepancyId: comparison.discrepancyId ?? '',
    lines: out.map((l) => ({ productId: l.productId, reasonCode: draft.chosen[l.productId] })), comment: needsComment ? draft.comment.trim() || null : null });
  const { state, submit, retry, fieldError } = useSubmit(send);
  if (!draft.editable) {
    return comparison.reasons?.comment ? <p className="text-body">{t('commentShown', { comment: comparison.reasons.comment })}</p> : null;
  }
  const ready = out.length > 0 && (!needsComment || draft.comment.trim() !== '');
  return (
    <div className="space-y-3">
      {/* Поле открывает «Другое» (решение 3 части C): без него домен комментарий не хранит, и введённый текст молча пропал бы. */}
      {needsComment && (
        <div>
          <label htmlFor={commentId} className="mb-1 block text-body font-medium">{t('commentRequired')}</label>
          <input id={commentId} name="reasonComment" maxLength={MAX_COMMENT} value={draft.comment} className={INPUT}
            aria-invalid={Boolean(fieldError('comment'))} onChange={(e) => draft.setComment(e.target.value)} />
          <FieldError messageKey={fieldError('comment')} />
        </div>
      )}
      <FieldError messageKey={fieldError('lines')} />
      <button type="button" className={PRIMARY_BUTTON} disabled={!ready || state.kind === 'sending'} onClick={() => void submit()}>{t('save')}</button>
      {state.kind === 'done' && <p role="status" className="text-body font-semibold">{t('saved')}</p>}
      <FormStatus state={state} onRetry={retry} />
    </div>
  );
}
