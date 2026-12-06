'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { SUGGESTION_REPLY_MAX, type SuggestionStatus, type SuggestionView } from '@/domain/feedback/types';
import { SUGGESTION_STATUSES } from '@/domain/platform/types';
import { formatDateTime } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { StatusBadge } from '@/ui/kit/StatusBadge';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON } from '@/ui/kit/tone';
import { setSuggestionStatusAction } from './actions';
import { screenTitle } from './screenTitle';

/** Карточка предложения у админа: автор (сотрудник или работник и кто записал), экран, фото, статус и ответ (A01). */
export function SuggestionAdminCard({ suggestion: s, timeZone }: { suggestion: SuggestionView; timeZone: string }) {
  const t = useTranslations();
  const locale = resolveLocale(useLocale());
  const [status, setStatus] = useState<SuggestionStatus>(s.status);
  const [reply, setReply] = useState(s.reply ?? '');
  const tooLong = reply.trim().length > SUGGESTION_REPLY_MAX;
  const save = useSubmit(() => setSuggestionStatusAction({ id: s.id, status, reply: reply.trim() || null }));
  const at = (iso: string) => formatDateTime(iso, { locale, timeZone });
  const author = s.author;

  return (
    <article data-testid="suggestion-card" className="flex flex-col gap-2 rounded-card border border-line p-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={s.status} kind="suggestion" />
        <span className="text-small text-ink-muted">{at(s.createdAt)}</span>
      </div>
      <p className="text-body font-semibold">
        {author.kind === 'worker'
          ? `${author.name} (${t('feedback.admin.worker')}) · ${t('feedback.admin.recordedBy', { name: author.recordedBy.name })}`
          : `${author.name} · ${t(`common.role.${author.role}`)}`}
        {author.locationName ? ` · ${author.locationName}` : ''}
      </p>
      <p className="whitespace-pre-wrap break-words text-body">{s.text}</p>
      {screenTitle(s.screen) && <p className="text-small text-ink-muted">{t('feedback.admin.screen', { screen: screenTitle(s.screen) })}</p>}
      {s.photoFileId && <a href={`/api/files/${s.photoFileId}`} target="_blank" rel="noreferrer" className="text-body underline">{t('feedback.admin.photo')}</a>}
      {s.statusChangedBy && s.statusChangedAt && (
        <p className="text-small text-ink-muted">{t('feedback.admin.changed', { name: s.statusChangedBy, time: at(s.statusChangedAt) })}</p>
      )}
      <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (!tooLong) void save.submit(); }}>
        <div className="flex flex-wrap gap-2">
          {SUGGESTION_STATUSES.map((value) => (
            <label key={value} className={`flex min-h-12 items-center gap-2 rounded-card border px-3 text-body ${status === value ? 'border-black font-semibold' : 'border-line'}`}>
              <input type="radio" name={`status-${s.id}`} checked={status === value} onChange={() => setStatus(value)} className="size-5" />
              {t(`common.suggestionStatus.${value}`)}
            </label>
          ))}
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-body">{t('feedback.admin.reply')}</span>
          <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={2} className={INPUT} />
          <FieldError messageKey={tooLong || save.fieldError('reply') ? 'feedback.admin.replyLength' : null} />
        </label>
        <FormStatus state={save.state} onRetry={save.retry} />
        {save.state.kind === 'done' && <p role="status" className="text-body">{t('feedback.admin.saved')}</p>}
        <button type="submit" disabled={save.state.kind === 'sending'} className={PRIMARY_BUTTON}>{t('feedback.admin.save')}</button>
      </form>
    </article>
  );
}
