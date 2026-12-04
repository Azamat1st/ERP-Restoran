'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SUGGESTION_TEXT_MAX, type SuggestionFrom } from '@/domain/feedback/types';
import type { Id } from '@/domain/platform/types';
import { type CapturedPhoto, PhotoCapture } from '@/ui/files/PhotoCapture';
import { drafts } from '@/ui/kit/drafts';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { PinPad } from '@/ui/kit/PinPad';
import { type ActionResponse, useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';
import { useViewer } from '@/ui/kit/viewer';
import { loadSuggestionFormAction, submitSuggestionAction } from './actions';
import { uploadSuggestionPhoto } from './upload';

/** Черновик панели: текст и ключи неотправленного предложения — по ключу на отправителя («я» или работник) и текст. */
const DRAFT_KEY = 'feedback';
const TEXT_KEY = 'feedback.textLength';

type Setup = { workers: { id: Id; fullName: string }[]; timeZone: string };
type Photo = { photo: CapturedPhoto; key: string };
/** Ключ запомнен вместе с текстом, с которым ушёл: изменённый текст — новое предложение, а не повтор старого. */
type SentKey = { key: string; text: string };
type Draft = { userId: Id; text: string; keys: Record<string, SentKey> };

/** Черновик привязан к учётке: на общем телефоне чужой текст не показывается и стирается. */
function loadDraft(userId: Id): Draft {
  const stored = drafts.load<Partial<Draft>>(DRAFT_KEY);
  if (stored?.userId === userId && typeof stored.text === 'string') return { userId, text: stored.text, keys: { ...stored.keys } };
  if (stored && userId) drafts.clear(DRAFT_KEY);
  return { userId, text: '', keys: {} };
}
const senderOf = (from: SuggestionFrom) => (from.kind === 'self' ? 'self' : `worker:${from.workerId}`);

/** «Adminga jo'natish» в шапке (не у админа): нижняя панель с предложением; экран подставляется сам. */
export function AdminSendButton() {
  const t = useTranslations('feedback');
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [screen, setScreen] = useState('');

  function openPanel() {
    const title = document.querySelector('header h1')?.textContent?.trim();
    setScreen(title ? `${pathname} — ${title}` : pathname);
    setOpen(true);
  }
  const close = () => setOpen(false);

  return (
    <>
      <button type="button" onClick={openPanel} className="min-h-12 whitespace-nowrap rounded-lg border border-gray-300 px-2 text-sm font-medium">
        {t('button')}
      </button>
      {open && (
        <Sheet title={t('title')} onClose={close}>
          <SuggestionForm screen={screen} onClose={close} />
        </Sheet>
      )}
    </>
  );
}

/** Панель уходит в body: шапка (sticky, z-20) — свой слой, и нижнее меню (z-30) иначе перекрыло бы кнопку «Отправить». */
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const t = useTranslations('feedback');
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40">
      <div role="dialog" aria-modal="true" aria-label={title} className="max-h-[92vh] w-full max-w-screen-md overflow-y-auto rounded-t-2xl bg-white p-4">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="flex-1 text-xl font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="min-h-12 px-3 text-base text-gray-600">{t('close')}</button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function textError(text: string): string | null {
  const length = text.trim().length;
  return length === 0 || length > SUGGESTION_TEXT_MAX ? TEXT_KEY : null;
}

function SuggestionForm({ screen, onClose }: { screen: string; onClose: () => void }) {
  const t = useTranslations('feedback');
  const userId = useViewer()?.userId ?? '';
  const [draft, setDraft] = useState(() => loadDraft(userId));
  const keys = useRef(draft.keys);
  const text = draft.text;
  const setText = (value: string) => setDraft((d) => ({ ...d, text: value }));
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [fromWorker, setFromWorker] = useState(false);
  const [workerId, setWorkerId] = useState('');
  const [stage, setStage] = useState<'form' | 'pin' | 'done'>('form');
  const [errors, setErrors] = useState<{ text?: string | null; worker?: string | null }>({});
  const uploaded = useRef<{ key: string; fileId: Id } | null>(null);

  useEffect(() => {
    // Без сети список работников не придёт — форма всё равно работает «от себя».
    loadSuggestionFormAction().then((r) => { if (r.ok) setSetup(r.data); }, () => undefined);
  }, []);
  useEffect(() => { if (userId) drafts.save(DRAFT_KEY, draft); }, [userId, draft]);

  /**
   * Ключ живёт в черновике до успешной отправки: повтор того же текста после «не отправлено» и закрытия панели не даёт дубля.
   * Текст изменили — новый ключ: иначе сервер вернул бы повтор старой записи, и новый текст молча пропал бы.
   */
  function keyFor(sender: string): string {
    const sentText = text.trim();
    const existing = keys.current[sender];
    if (existing?.text === sentText) return existing.key;
    const key = crypto.randomUUID();
    keys.current = { ...keys.current, [sender]: { key, text: sentText } };
    setDraft((d) => ({ ...d, keys: keys.current }));
    return key;
  }

  async function send(from: SuggestionFrom): Promise<ActionResponse<{ id: Id }>> {
    const idempotencyKey = keyFor(senderOf(from));
    let photoFileId: Id | null = null;
    if (photo) {
      if (uploaded.current?.key !== photo.key) {
        const up = await uploadSuggestionPhoto(photo.photo, photo.key);
        if (!up.ok) return up;
        uploaded.current = { key: photo.key, fileId: up.data.fileId };
      }
      photoFileId = uploaded.current.fileId;
    }
    return submitSuggestionAction({ idempotencyKey, text, photoFileId, screen, from, clientCreatedAt: new Date().toISOString() });
  }
  function finish() {
    drafts.clear(DRAFT_KEY);
    setStage('done');
  }
  const submitter = useSubmit(() => send({ kind: 'self' }), { onDone: finish });

  async function sendFromWorker(pin: string) {
    const response = await send({ kind: 'worker', workerId, pin });
    if ('crash' in response) throw Object.assign(new Error('crash'), { digest: response.crash.requestId });
    if (response.ok) finish();
    return response;
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const next = { text: textError(text), worker: fromWorker && !workerId ? 'feedback.from.pickWorker' : null };
    setErrors(next);
    if (next.text || next.worker) return;
    if (fromWorker) setStage('pin');
    else void submitter.submit();
  }

  if (stage === 'done') {
    return (
      <div className="flex flex-col gap-3">
        <p role="status" className={`rounded-xl border p-3 text-base ${TONE_CLASSES.ok}`}>{t('sent')}</p>
        <Link href="/profile/suggestions" onClick={onClose} className={SECONDARY_BUTTON}>{t('openMine')}</Link>
        <button type="button" onClick={onClose} className={PRIMARY_BUTTON}>{t('close')}</button>
      </div>
    );
  }
  const worker = setup?.workers.find((w) => w.id === workerId);
  if (stage === 'pin' && worker && setup) {
    return (
      <div className="flex flex-col gap-3">
        <p className="whitespace-pre-wrap break-words text-xl text-gray-700">«{text.trim()}»</p>
        <PinPad prompt={t('pinTitle')} workerName={worker.fullName} timeZone={setup.timeZone} onSubmit={sendFromWorker} onReject={() => setStage('form')} />
      </div>
    );
  }

  const textFieldError = errors.text ?? (submitter.fieldError('text') ? TEXT_KEY : null);
  const workers = setup?.workers ?? [];
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
      <p className="text-base text-gray-600">{t('hint')}</p>
      {workers.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-base font-medium">{t('from.label')}</legend>
          <div className="flex gap-2">
            <Choice checked={!fromWorker} onChange={() => setFromWorker(false)} label={t('from.self')} />
            <Choice checked={fromWorker} onChange={() => setFromWorker(true)} label={t('from.worker')} />
          </div>
          {fromWorker && (
            <label className="flex flex-col gap-1">
              <span className="text-base">{t('from.pickWorker')}</span>
              <select value={workerId} onChange={(e) => setWorkerId(e.target.value)} className={INPUT}>
                <option value="">—</option>
                {workers.map((w) => <option key={w.id} value={w.id}>{w.fullName}</option>)}
              </select>
              <FieldError messageKey={errors.worker} />
            </label>
          )}
        </fieldset>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-base font-medium">{t('text')}</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} className={INPUT} aria-invalid={textFieldError ? true : undefined} />
        <FieldError messageKey={textFieldError} />
      </label>
      <PhotoCapture purpose="suggestion" mode="any" onCaptured={(p) => setPhoto({ photo: p, key: crypto.randomUUID() })} onRemoved={() => setPhoto(null)} />
      <p className="text-sm text-gray-500">{t('auto', { screen })}</p>
      <FormStatus state={submitter.state} onRetry={submitter.retry} />
      <button type="submit" disabled={submitter.state.kind === 'sending'} className={PRIMARY_BUTTON}>{fromWorker ? t('next') : t('send')}</button>
    </form>
  );
}

function Choice({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <label className={`flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl border px-3 text-base ${checked ? 'border-gray-900 font-semibold' : 'border-gray-300'}`}>
      <input type="radio" checked={checked} onChange={onChange} className="size-5" />
      {label}
    </label>
  );
}
