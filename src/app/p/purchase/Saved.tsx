'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { SubmitPurchaseResult } from '@/domain/purchasing/types';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { shareTextAction } from '../actions';
import type { Kind } from './model';

/** «Сохранено»; у заказа — экран «Отправить поставщику»: «Поделиться» (Web Share) и «Скопировать текст» (§8). */
export function Saved({ kind, result }: { kind: Kind; result: SubmitPurchaseResult }) {
  const t = useTranslations('purchasing.ui');
  const tc = useTranslations('common');
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Экран появляется только после сохранения — в браузере, navigator есть.
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    if (kind !== 'supplier_order') return;
    void shareTextAction(result.documentId).then((r) => { if (!('crash' in r) && r.ok) setText(r.data.text); });
  }, [kind, result.documentId]);

  return (
    <div className="space-y-4">
      <p role="status" className="text-h1">
        {t(kind === 'self' ? 'saved.purchase' : 'saved.order', { number: result.number })} · {tc(`docStatus.${result.status}`)}
      </p>
      {kind === 'supplier_order' && (
        <section className="space-y-3" aria-labelledby="share-title">
          <h2 id="share-title" className="text-h2">{t('share.title')}</h2>
          {text && <pre data-testid="share-text" className="whitespace-pre-wrap rounded-card bg-white p-4 text-body">{text}</pre>}
          <div className="grid gap-2">
            {canShare && text && <button type="button" className={PRIMARY_BUTTON} onClick={() => void navigator.share({ text }).catch(() => undefined)}>{t('share.share')}</button>}
            {text && (
              <button type="button" className={SECONDARY_BUTTON} onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false))}>
                {copied ? t('share.copied') : t('share.copy')}
              </button>
            )}
          </div>
        </section>
      )}
      <div className="grid gap-2">
        <a href={kind === 'self' ? '/p/purchase?kind=self' : '/p/purchase?kind=supplier_order'} className={SECONDARY_BUTTON}>{t(kind === 'self' ? 'saved.another' : 'saved.anotherOrder')}</a>
      </div>
    </div>
  );
}
