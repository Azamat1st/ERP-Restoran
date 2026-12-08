'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { ShiftFormData, ShiftState, SubmitShiftResult } from '@/domain/cash';
import { closingDiff, computeGaps, expectedClosing } from '@/domain/cash/formula';
import type { ShiftGap, ShiftKind } from '@/domain/cash/types';
import type { ShiftOfflineInput } from '@/domain/cash/offline';
import type { Id } from '@/domain/platform/types';
import type { OutboxPhoto } from '@/offline/idb';
import { outbox } from '@/offline/outbox';
import { isLocalPhoto, localPhotos } from '@/offline/shift-photos';
import { DraftPrompt } from '@/ui/kit/DraftPrompt';
import { draftKey, drafts } from '@/ui/kit/drafts';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { PinPad } from '@/ui/kit/PinPad';
import { Screen } from '@/ui/kit/Screen';
import { type ActionResponse, isNetworkFailure, SUBMIT_TIMEOUT_MS, useSubmit, withTimeout } from '@/ui/kit/submit';
import { toResult } from '../_ship/model';
import { useDraftSave } from '../receive/lines';
import { confirmAdvanceAction, countCloseAction, saveDraftAction, submitShiftAction } from './actions';
import { Closing, type Counted, GapList } from './Closing';
import { Advances, Expenses, Moves, Refunds } from './Extras';
import { emptyState, type ExpenseRules, type FormState, fromLines, incompleteCount, isFormState, toLines } from './model';
import { Revenue } from './Revenue';

const FORM_ID = 'shift-report';
const SAVE_DELAY_MS = 1000;
type Worker = { id: Id; fullName: string };
type Step = { kind: 'form' } | { kind: 'close' } | { kind: 'advance'; rowKey: string };
type PendingClose = { closingCount: number; workerId: Id; pin: string };
/** `queueUserId` — владелец устройства, подтверждённый сервером: только он ставит смену в очередь телефона (null — очереди нет). */
type Props = { data: ShiftFormData; shift: ShiftState; workers: Worker[]; header: ReactNode; onSwitchKind: (kind: ShiftKind) => void; queueUserId: Id | null };
const NO_NETWORK = () => new TypeError('Failed to fetch');
const photoOf = (line: object): string | null => (line as { photoFileId?: string | null }).photoFileId ?? null;

/** Открытая смена: секции формы, «Что осталось заполнить», пересчёт закрытия вдвоём и «Сдать смену» кнопкой внизу. */
export function ShiftForm({ data, shift, workers, header, onSwitchKind, queueUserId }: Props) {
  const t = useTranslations('cash.report');
  const router = useRouter();
  const key = draftKey('/l/report', shift.id);
  const [state, setState] = useState<FormState>(() => fromLines(shift.lines));
  const [dirty, setDirty] = useState(false);
  const [step, setStep] = useState<Step>({ kind: 'form' });
  const [counted, setCounted] = useState<Counted | null>(() => (shift.closingCount === null ? null
    : { closingCount: shift.closingCount, expected: shift.expected ?? 0, diff: shift.diff ?? 0 }));
  const [overLimit, setOverLimit] = useState<ReadonlySet<string>>(new Set());
  // пересчёт закрытия без сети: PIN второго проверит сервер при отправке смены (хранится только в очереди телефона до отправки)
  const [pendingClose, setPendingClose] = useState<PendingClose | null>(null);
  const queuedRef = useRef(false);
  const [serverSaved, setServerSaved] = useState<'idle' | 'saved' | 'failed'>('idle');
  const change = (patch: Partial<FormState>) => { setDirty(true); setState((s) => ({ ...s, ...patch })); };
  useDraftSave(key, state, dirty);

  const lines = useMemo(() => toLines(state), [state]);
  const rules: ExpenseRules = useMemo(() => ({ receiptMinOf: (articleId) => data.refs.articles.find((a) => a.id === articleId)?.receiptPhotoMin ?? data.thresholds.receiptPhotoMin }), [data]);
  const incomplete = incompleteCount(state, rules);

  // черновик и на сервере: «Что осталось заполнить» читает его же, а закрытая вкладка ничего не теряет
  useEffect(() => {
    if (!dirty) return undefined;
    const timer = setTimeout(async () => {
      try {
        const result = await saveDraftAction({ shiftId: shift.id, payload: { lines } });
        setServerSaved('crash' in result || !result.ok ? 'failed' : 'saved');
      } catch {
        setServerSaved(navigator.onLine ? 'failed' : 'idle'); // без сети черновик остаётся в телефоне, жаловаться не на что
      }
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [dirty, lines, shift.id]);

  /** Без сети: смена с фото и пересчётом — в очередь телефона (ключ = ключ сдачи), экран покажет «ждёт отправки». */
  async function queueShift(submitKey: string, clientSubmittedAt: string): Promise<ActionResponse<SubmitShiftResult>> {
    if (!queueUserId) throw NO_NETWORK();
    const localIds = [...new Set(lines.map(photoOf).filter(isLocalPhoto))];
    const photos: OutboxPhoto[] = [];
    for (const id of localIds) {
      const photo = await localPhotos.load(id);
      if (!photo) return { ok: false, error: { code: 'VALIDATION', messageKey: 'errors.validation', fields: { lines: 'offline.shift.photoLost' } } };
      photos.push(photo);
    }
    const payload: ShiftOfflineInput = { shiftId: shift.id, submitKey, diffComment: state.diffComment.trim() || null, clientSubmittedAt,
      lines: lines.map((l) => (isLocalPhoto(photoOf(l)) ? { ...l, photoFileId: `local:${localIds.indexOf(photoOf(l) ?? '')}` } : { ...l })),
      close: pendingClose && { closingCount: pendingClose.closingCount, signer: { workerId: pendingClose.workerId, pin: pendingClose.pin } } };
    queuedRef.current = true;
    await outbox.enqueueShift({ userId: queueUserId, payload, photos, localPhotoIds: localIds });
    if (navigator.onLine) void outbox.send(submitKey);
    const expected = expectedClosing(shift.openedCount ?? 0, lines, shift.pickedUp);
    return { ok: true, data: { shiftId: shift.id, expected, diff: counted ? closingDiff(counted.closingCount, expected) : 0, reportStatus: 'draft', shortageId: null } };
  }
  const submit = useSubmit<SubmitShiftResult>(async (submitKey) => {
    const clientSubmittedAt = new Date().toISOString();
    const viaQueue = !navigator.onLine || pendingClose !== null || lines.some((l) => isLocalPhoto(photoOf(l)));
    if (!viaQueue) {
      try {
        return await submitShiftAction({ shiftId: shift.id, submitKey, lines, diffComment: state.diffComment.trim() || null, clientSubmittedAt });
      } catch (error) {
        if (!isNetworkFailure(error) || !queueUserId) throw error;
      }
    }
    return queueShift(submitKey, clientSubmittedAt);
  }, { onDone: () => { if (queuedRef.current) return; drafts.clear(key); router.refresh(); } });
  // отказ «аванс выше порога» запоминаем (рисуем флажок «согласовано» у этого сотрудника), даже когда состояние отправки сменится
  const overId = submit.state.kind === 'invalid' && submit.state.error.messageKey === 'cash.advance.overLimit' ? submit.state.error.meta?.employeeId : null;
  if (typeof overId === 'string' && !overLimit.has(overId)) setOverLimit(new Set([...overLimit, overId]));

  const shown: Counted | null = counted && { closingCount: counted.closingCount, expected: expectedClosing(shift.openedCount ?? 0, lines, shift.pickedUp),
    diff: closingDiff(counted.closingCount, expectedClosing(shift.openedCount ?? 0, lines, shift.pickedUp)) };
  const gaps = computeGaps({ registers: data.location.hasCashRegister ? data.refs.registers : [], terminals: data.refs.terminals, aggregators: data.refs.aggregators, lines,
    openedCount: shift.openedCount, closingCount: counted?.closingCount ?? null, signed: counted !== null || shift.signed,
    timesheet: shift.gaps.some((g) => g.field === 'timesheet') ? 'empty' : 'filled', pendingShifts: shift.gaps.filter((g) => g.field === 'shift').map((g) => g.ref as ShiftKind) });
  const blocking = gaps.some((g) => g.field === 'z' || g.field === 'closing' || g.field === 'signer');
  const commentMissing = shown !== null && shown.diff < 0 && !state.diffComment.trim();
  const canSubmit = !blocking && incomplete === 0 && !commentMissing && submit.state.kind !== 'sending';

  const jump = (gap: ShiftGap) => {
    if (gap.field === 'timesheet') return router.push('/l/timesheet');
    if (gap.field === 'shift') return onSwitchKind(gap.ref as ShiftKind);
    const target = document.getElementById(gap.field === 'closing' || gap.field === 'signer' ? `gap-${gap.field}` : `gap-${gap.field}:${gap.ref}`);
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return (target?.querySelector('input,select,button') as HTMLElement | null)?.focus();
  };

  const signer = workers.find((w) => w.id === state.signerId) ?? null;
  async function sendClosePin(pin: string) {
    try {
      const result = toResult(await withTimeout(countCloseAction({ shiftId: shift.id, closingCount: state.closing ?? 0, lines, signer: { workerId: state.signerId ?? '', pin } }), SUBMIT_TIMEOUT_MS));
      if (result.ok) {
        setCounted(result.data);
        setStep({ kind: 'form' });
      }
      return result;
    } catch (error) {
      if (!queueUserId || !isNetworkFailure(error)) throw error;
      // сети нет: пересчёт запоминаем в телефоне; сервер проверит PIN при отправке, а неверный вернёт смену на исправление
      const closingCount = state.closing ?? 0;
      const expected = expectedClosing(shift.openedCount ?? 0, lines, shift.pickedUp);
      const local = { closingCount, expected, diff: closingDiff(closingCount, expected) };
      setPendingClose({ closingCount, workerId: state.signerId ?? '', pin });
      setCounted(local);
      setStep({ kind: 'form' });
      return { ok: true as const, data: local };
    }
  }
  const advanceRow = step.kind === 'advance' ? state.advances.find((a) => a.key === step.rowKey) : undefined;
  const advancePerson = advanceRow ? data.refs.employees.find((e) => e.id === advanceRow.employeeId) : undefined;
  async function sendAdvancePin(pin: string) {
    const result = toResult(await withTimeout(confirmAdvanceAction({ shiftId: shift.id, employeeId: advanceRow?.employeeId ?? '', pin }), SUBMIT_TIMEOUT_MS));
    if (result.ok) {
      setState((s) => ({ ...s, advances: s.advances.map((a) => (a.key === advanceRow?.key ? { ...a, pinConfirmed: true } : a)) }));
      setStep({ kind: 'form' });
    }
    return result;
  }

  if (step.kind === 'close' && signer) {
    return (
      <Screen titleKey="cash.report.title">
        <PinPad workerName={signer.fullName} prompt={t('closePinPrompt')} timeZone={data.timezone} onSubmit={sendClosePin} onReject={() => setStep({ kind: 'form' })} />
      </Screen>
    );
  }
  if (step.kind === 'advance' && advanceRow && advancePerson) {
    return (
      <Screen titleKey="cash.report.title">
        <PinPad workerName={advancePerson.fullName} prompt={t('advancePinPrompt', { month: advanceRow.month })} timeZone={data.timezone} onSubmit={sendAdvancePin} onReject={() => setStep({ kind: 'form' })} />
      </Screen>
    );
  }

  const common = { data, state, onChange: change, rules };
  return (
    <Screen titleKey="cash.report.title" backHref="/l" primaryAction={{ labelKey: 'cash.report.submit', form: FORM_ID, disabled: !canSubmit }}>
      <div className="space-y-4">
        {header}
        <DraftPrompt<unknown> draftKey={key} onRestore={(v) => { if (isFormState(v)) { setState({ ...emptyState(), ...v }); setDirty(true); } }} onDiscard={() => undefined} />
        <FormStatus state={submit.state} onRetry={submit.retry} />
        <GapList gaps={gaps} data={data} onJump={jump} />
        <form id={FORM_ID} className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit.submit(); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault(); }}>
          <Revenue data={data} state={state} onChange={change} />
          <Refunds {...common} />
          <Expenses {...common} />
          <Advances {...common} overLimit={overLimit} onPin={(rowKey) => setStep({ kind: 'advance', rowKey })} />
          <Moves {...common} />
          <Closing data={data} workers={workers} closing={state.closing} signerId={state.signerId} counted={shown} diffComment={state.diffComment}
            diffCommentError={submit.fieldError('diffComment')} onClosing={(closing) => change({ closing })} onSigner={(signerId) => change({ signerId })}
            onComment={(diffComment) => change({ diffComment })} onCount={() => setStep({ kind: 'close' })} />
          <FieldError messageKey={submit.fieldError('lines')} />
          {incomplete > 0 && <p role="alert" className="text-small font-medium text-red-text">{t('incomplete', { count: incomplete })}</p>}
          {serverSaved === 'failed' && <p role="status" className="text-small text-ink-muted">{t('draftNotSaved')}</p>}
        </form>
      </div>
    </Screen>
  );
}
