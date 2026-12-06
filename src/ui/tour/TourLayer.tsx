'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useMessages, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { SIDEBAR_ROLES } from '@/ui/kit/Screen';
import { useViewer } from '@/ui/kit/viewer';
import { useNav } from '@/ui/nav/useNav';
import { markTourAction } from './actions';
import { SECTION_AUTO_KEY, resolveText, sectionStepsFor, hasSectionTexts, secTourKey, TOUR_VERSION, tourStepsFor, wsTourKey, type TourStep } from './steps';
import { captionIndex, tagButtons } from './autoAnchors';
import { pollForTour } from './poll';
import { RESTART_SECTION_TOUR_EVENT } from './restart';
import { findTarget, isScreenBusy, sectionTargets } from './targets';
import { type ResolvedStep, TourOverlay, type TourOutcomeChoice } from './TourOverlay';

const DESKTOP_QUERY = '(min-width: 1024px)';
const POLL_MS = 150;
const POLL_TRIES = 20;
const RESTART_DELAY_MS = 350;

type Active = { key: string; pathname: string; isSection: boolean; steps: readonly ResolvedStep[] };

/**
 * Знакомство с платформой (U.3.6): на главной — по плиткам и пунктам меню, в разделе — по его кнопкам (если у раздела есть тексты).
 * Один раз на сотрудника (отметка на сервере приходит в `viewer`), не стартует поверх окна, ошибки и без сети, поверх идущей — тоже.
 */
export function TourLayer() {
  const viewer = useViewer();
  const nav = useNav();
  const pathname = usePathname();
  const query = useSearchParams();
  const messages = useMessages() as Record<string, unknown>;
  const t = useTranslations();
  const [isDesktop, setDesktop] = useState(false);
  const [endedKeys, setEndedKeys] = useState<readonly string[]>([]);
  const [started, setActive] = useState<Active | null>(null);
  // Ушли с экрана посреди экскурсии (редирект, ссылка мимо слоя): слой закрывается без отметки.
  const active = started && started.pathname === pathname ? started : null;

  useEffect(() => {
    const media = window.matchMedia(DESKTOP_QUERY);
    const sync = () => setDesktop(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  const isSeen = useCallback((key: string) => endedKeys.includes(key) || (viewer?.seenTours[key] ?? 0) >= (key === SECTION_AUTO_KEY ? 1 : TOUR_VERSION), [endedKeys, viewer]);
  const mode = isDesktop && viewer && (SIDEBAR_ROLES as readonly string[]).includes(viewer.role) ? 'sidebar' : 'bottom';
  const queryString = query.toString();

  const resolve = useCallback((steps: readonly TourStep[]): ResolvedStep[] => steps.flatMap((step) => {
    const el = findTarget(step);
    const text = resolveText(messages, step.textKeys);
    if (!el || !text) return [];
    const title = step.labelKey ? t(step.labelKey) : (step.titleKey ? resolveText(messages, [step.titleKey]) : undefined) ?? el.getAttribute('aria-label') ?? el.textContent?.trim() ?? '';
    return [{ step, title, text }];
  }), [messages, t]);

  // Старт: нужная экскурсия есть, не виденная, экран не занят и цели нарисованы (ждём отрисовку до трёх секунд).
  const startKey = useMemo(() => {
    if (!viewer || !nav) return null;
    if (pathname === nav.home?.href) return { key: wsTourKey(nav.kind), sectionId: null };
    const sectionId = nav.helpFor(pathname, new URLSearchParams(queryString));
    return sectionId ? { key: secTourKey(sectionId), sectionId } : null;
  }, [viewer, nav, pathname, queryString]);

  // Кнопки без своего `data-tour` получают его по подписи (autoAnchors): одно объяснение на все экраны.
  const anchorSection = startKey?.sectionId ?? null;
  useEffect(() => {
    if (!nav) return;
    const index = captionIndex(messages, anchorSection);
    let frame = 0;
    const run = () => { frame = 0; tagButtons(document, index); };
    run();
    const observer = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(run); });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => { observer.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [nav, messages, anchorSection]);

  useEffect(() => {
    if (active || !viewer || !nav || !startKey || isSeen(startKey.key)) return;
    const { key, sectionId } = startKey;
    if (sectionId && (isSeen(SECTION_AUTO_KEY) || !hasSectionTexts(messages, sectionId))) return;
    return pollForTour({
      isBusy: isScreenBusy,
      build: () => resolve(sectionId ? sectionStepsFor(messages, sectionId, sectionTargets()) : tourStepsFor(nav, mode, { founder: viewer.role === 'admin' })),
      onReady: (steps) => setActive({ key, pathname, isSection: sectionId !== null, steps: steps as readonly ResolvedStep[] }),
      intervalMs: POLL_MS,
      maxTries: POLL_TRIES,
    });
  }, [active, viewer, nav, startKey, isSeen, messages, mode, resolve, pathname]);

  // «Пройти экскурсию раздела» с листа «?»: шаги текущего экрана заново, отметки «просмотрено» не мешают.
  const restartSectionId = startKey?.sectionId ?? null;
  useEffect(() => {
    if (!restartSectionId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onRestart = () => {
      // Лист «?» ещё закрывается: ждём, пока он уйдёт с экрана, и показываем шаги.
      timer = setTimeout(() => {
        const steps = resolve(sectionStepsFor(messages, restartSectionId, sectionTargets()));
        if (steps.length > 0) setActive({ key: secTourKey(restartSectionId), pathname, isSection: true, steps });
      }, RESTART_DELAY_MS);
    };
    window.addEventListener(RESTART_SECTION_TOUR_EVENT, onRestart);
    return () => { window.removeEventListener(RESTART_SECTION_TOUR_EVENT, onRestart); clearTimeout(timer); };
  }, [restartSectionId, messages, resolve, pathname]);

  const onEnd = useCallback((outcome: TourOutcomeChoice, options?: { noMoreSections?: boolean }) => {
    if (!active) return;
    const keys = options?.noMoreSections ? [active.key, SECTION_AUTO_KEY] : [active.key];
    setActive(null);
    setEndedKeys((prev) => [...prev, ...keys]);
    // Не удалось записать — экскурсия покажется ещё раз; сбой уже записан в журнал сервера (guardAction).
    void markTourAction({ tourKey: active.key, version: TOUR_VERSION, outcome });
    if (options?.noMoreSections) void markTourAction({ tourKey: SECTION_AUTO_KEY, version: 1, outcome: 'skipped' });
  }, [active]);

  if (!active) return null;
  return <TourOverlay key={active.key} steps={active.steps} isSection={active.isSection} isDesktop={isDesktop} onEnd={onEnd} />;
}
