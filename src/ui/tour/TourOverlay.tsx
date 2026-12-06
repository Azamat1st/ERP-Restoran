'use client';

import { useTranslations } from 'next-intl';
import { type CSSProperties, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PRIMARY_BUTTON } from '@/ui/kit/tone';
import { findTarget } from './targets';
import type { TourStep } from './steps';

export type ResolvedStep = { step: TourStep; title: string; text: string };
export type TourOutcomeChoice = 'finished' | 'skipped';

type Props = {
  steps: readonly ResolvedStep[];
  /** Экскурсия раздела: под кнопками появляется «Не показывать в других разделах». */
  isSection: boolean;
  isDesktop: boolean;
  onEnd: (outcome: TourOutcomeChoice, options?: { noMoreSections?: boolean }) => void;
};

const PAD = 8;
const CARD_WIDTH = 380;
const CARD_HEIGHT = 260;
const FOCUSABLE = 'button:not([disabled])';

type Rect = { top: number; left: number; width: number; height: number };

const rectOf = (el: HTMLElement): Rect => {
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
};

/**
 * Слой одного шага (U.3.6): затемнение с вырезом и обводкой вокруг цели, призыв, затем объяснение. Нажатие на цель — объяснение,
 * без перехода; мимо цели — ничего. Клавиатура: фокус на цели, Enter и пробел — объяснение, Esc — пропустить, Tab держится внутри.
 */
export function TourOverlay({ steps, isSection, isDesktop, onEnd }: Props) {
  const t = useTranslations('tour');
  const [index, setIndex] = useState(0);
  const [isOpen, setOpen] = useState(false);
  // Рамка помнит, чей это шаг: пока новая цель не измерена, старая рамка и призыв не рисуются (иначе призыв предыдущего шага перекрывает новую цель).
  const [measured, setMeasured] = useState<{ id: string; rect: Rect } | null>(null);
  const callId = useId();
  const titleId = useId();
  const textId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  const current = steps[index];
  const isLast = index === steps.length - 1;
  const rect = current && measured?.id === current.step.id ? measured.rect : null;

  const measure = useCallback(() => {
    const el = current ? findTarget(current.step) : null;
    setMeasured(current && el ? { id: current.step.id, rect: rectOf(el) } : null);
  }, [current]);

  // Первым делом запоминаем, где был фокус, и вернём его при выходе.
  useEffect(() => {
    opener.current = document.activeElement;
    return () => { if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true }); };
  }, []);

  // Цель шага: в центр экрана, фокус на ней, `aria-describedby` с призывом.
  useLayoutEffect(() => {
    if (!current) return;
    const el = findTarget(current.step);
    if (!el) return;
    const hadTabIndex = el.getAttribute('tabindex');
    if (el.tabIndex < 0) el.setAttribute('tabindex', '0');
    const prevDescribed = el.getAttribute('aria-describedby');
    el.setAttribute('aria-describedby', callId);
    el.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
    el.focus({ preventScroll: true });
    const frame = requestAnimationFrame(measure);
    return () => {
      cancelAnimationFrame(frame);
      if (hadTabIndex === null) el.removeAttribute('tabindex'); else el.setAttribute('tabindex', hadTabIndex);
      if (prevDescribed === null) el.removeAttribute('aria-describedby'); else el.setAttribute('aria-describedby', prevDescribed);
    };
  }, [current, callId, measure]);

  useEffect(() => {
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [measure]);

  useEffect(() => { if (isOpen) nextButton.current?.focus(); }, [isOpen, index]);

  const next = useCallback(() => {
    // Шаг без цели на экране пропускается.
    let i = index + 1;
    while (i < steps.length && !findTarget(steps[i]?.step ?? { selector: '', scope: 'any' })) i += 1;
    if (i >= steps.length) { onEnd('finished'); return; }
    setOpen(false);
    setIndex(i);
  }, [index, steps, onEnd]);

  // Клавиатура на всём документе: пока идёт экскурсия, страница под ней не живёт.
  useEffect(() => {
    const target = () => (current ? findTarget(current.step) : null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onEnd('skipped'); return; }
      if (e.key === 'Tab') {
        const items = isOpen ? [...(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])] : [];
        e.preventDefault();
        if (items.length === 0) { target()?.focus({ preventScroll: true }); return; }
        const at = items.indexOf(document.activeElement as HTMLElement);
        items[(at + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
        return;
      }
      const el = target();
      const onTarget = !!el && !!document.activeElement && el.contains(document.activeElement) && !dialog.current?.contains(document.activeElement);
      if (!isOpen && onTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); setOpen(true); }
    };
    const onKeyUp = (e: KeyboardEvent) => { if (e.key === ' ' && !dialog.current?.contains(e.target as Node)) e.preventDefault(); };
    const onClickCapture = (e: MouseEvent) => {
      const el = target();
      if (!el || !(e.target instanceof Node) || !el.contains(e.target) || (e.target as Element).closest('[data-tour-layer]')) return;
      e.preventDefault(); e.stopPropagation(); setOpen(true);
    };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('click', onClickCapture, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('click', onClickCapture, true);
    };
  }, [current, isOpen, onEnd]);

  if (!current || typeof document === 'undefined') return null;

  const onLayerClick = (e: React.MouseEvent) => {
    if (isOpen || !rect) return;
    const inside = e.clientX >= rect.left - PAD && e.clientX <= rect.left + rect.width + PAD && e.clientY >= rect.top - PAD && e.clientY <= rect.top + rect.height + PAD;
    if (inside) setOpen(true);
  };

  const hole: CSSProperties | undefined = rect
    ? { top: rect.top - PAD, left: rect.left - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }
    : undefined;
  const spaceBelow = rect ? window.innerHeight - (rect.top + rect.height + PAD) : 0;
  const callBelow = !rect || spaceBelow > 160 || rect.top < 140;
  const callStyle: CSSProperties = rect && callBelow ? { top: rect.top + rect.height + PAD + 12 } : { bottom: rect ? window.innerHeight - rect.top + PAD + 12 : 24 };

  // Объяснение: на телефоне нижний лист (для нижнего меню — верхний); на компьютере карточка рядом с целью, нет места — нижний лист.
  const cardBeside = isDesktop && rect !== null && (spaceBelow > CARD_HEIGHT || rect.top > CARD_HEIGHT + PAD);
  const cardStyle: CSSProperties | undefined = cardBeside && rect
    ? { left: Math.max(16, Math.min(rect.left, window.innerWidth - CARD_WIDTH - 16)), width: CARD_WIDTH,
        ...(spaceBelow > CARD_HEIGHT ? { top: rect.top + rect.height + PAD + 12 } : { bottom: window.innerHeight - rect.top + PAD + 12 }) }
    : undefined;
  const sheetPos = current.step.placement === 'top' ? 'inset-x-0 top-0 rounded-b-card' : 'inset-x-0 bottom-0 rounded-t-card';

  return createPortal(
    <div data-tour-layer="" className="fixed inset-0 z-[60]" onClick={onLayerClick}>
      {hole ? (
        <div className="pointer-events-none fixed rounded-card outline outline-2 outline-green" style={{ ...hole, boxShadow: '0 0 0 100vmax rgb(10 18 13 / 0.7)' }} />
      ) : (
        <div className="pointer-events-none fixed inset-0 bg-night/70" />
      )}
      {!isOpen && rect && (
        <div className="pointer-events-none fixed inset-x-4 flex justify-center" style={callStyle}>
          <div className="pointer-events-auto w-full max-w-sm rounded-card bg-white p-3 text-ink shadow-soft">
            <p id={callId} role="status" className="text-body font-semibold">{t('call')}</p>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-small text-ink-muted">
              <span>{t('progress', { n: index + 1, total: steps.length })}</span>
              <button type="button" onClick={(e) => { e.stopPropagation(); onEnd('skipped'); }} className="min-h-tap font-semibold text-ink underline">{t('skip')}</button>
            </p>
          </div>
        </div>
      )}
      {isOpen && (
        <div
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={textId}
          className={`fixed bg-white p-4 text-ink shadow-soft ${cardStyle ? 'rounded-card' : `${sheetPos} pb-safe mx-auto max-w-xl`}`}
          style={cardStyle}
          onClick={(e) => e.stopPropagation()}
        >
          <p className="text-small text-ink-muted">{t('progress', { n: index + 1, total: steps.length })}</p>
          <h2 id={titleId} className="mt-1 text-h2 font-semibold">{current.title}</h2>
          <p id={textId} className="mt-2 text-body">{current.text}</p>
          <div className="mt-4 flex flex-col gap-2">
            <button ref={nextButton} type="button" onClick={next} className={PRIMARY_BUTTON}>{isLast ? t('done') : t('next')}</button>
            <button type="button" onClick={() => onEnd('skipped')} className="min-h-tap text-body font-semibold text-ink underline">{t('skip')}</button>
            {isSection && (
              <button type="button" onClick={() => onEnd('skipped', { noMoreSections: true })} className="min-h-tap text-body text-ink-muted underline">{t('noMoreSections')}</button>
            )}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
