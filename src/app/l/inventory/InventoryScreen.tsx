'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { InventoryResult, InventorySheet } from '@/domain/movement/types';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { useViewer } from '@/ui/kit/viewer';
import type { SheetProduct } from '../receive/products';
import { startInventoryAction } from './actions';
import { MarketResult, type MarketPoint } from './MarketResult';
import { Result } from './Result';
import { Sheet } from './Sheet';

type Step = { kind: 'start' } | { kind: 'sheet'; sheet: InventorySheet; mine: boolean } | { kind: 'result'; result: InventoryResult };

/** Инвентаризация (§10, история 75): «Начать» → лист → итог — три экрана; черновик живёт на сервере, не на устройстве. */
export function InventoryScreen({ open, authorUserId, products, currencySymbol, market }: { open: InventorySheet | null; authorUserId: string | null;
  products: SheetProduct[]; currencySymbol: string; market: MarketPoint | null }) {
  const viewer = useViewer();
  const router = useRouter();
  const isAdmin = viewer?.role === 'admin';
  const [step, setStep] = useState<Step>(() => (open ? { kind: 'sheet', sheet: open, mine: authorUserId === viewer?.userId } : { kind: 'start' }));
  const toHome = useCallback(() => router.push('/l'), [router]);
  if (step.kind === 'start') {
    return <Start market={market !== null} onStarted={(sheet) => setStep({ kind: 'sheet', sheet, mine: true })} onAlreadyOpen={() => router.refresh()} />;
  }
  if (step.kind === 'sheet') {
    return <Sheet sheet={step.sheet} products={products} market={market !== null} canCancel={step.mine || isAdmin} onCancelled={toHome}
      onFinished={(result) => setStep({ kind: 'result', result })} />;
  }
  if (market) return <MarketResult result={step.result} point={market} currencySymbol={currencySymbol} adminCancel={isAdmin} onCancelled={toHome} />;
  return <Result result={step.result} currencySymbol={currencySymbol} adminCancel={isAdmin} onCancelled={toHome} />;
}

/** Ревизия Маркета — та же инвентаризация; меняются только слова (решение 2 части A2B). */
function Start({ market, onStarted, onAlreadyOpen }: { market: boolean; onStarted: (sheet: InventorySheet) => void; onAlreadyOpen: () => void }) {
  const t = useTranslations('movement.inventory.ui');
  const send = useCallback((idempotencyKey: string) => startInventoryAction({ idempotencyKey }), []);
  const { state, submit, retry } = useSubmit(send, { onDone: onStarted });
  const alreadyOpen = state.kind === 'invalid' && state.error.code === 'CONFLICT' && Boolean(state.error.meta?.inventoryId);
  return (
    <Screen titleKey={market ? 'movement.inventory.ui.market.title' : 'movement.inventory.ui.title'} backHref="/l"
      primaryAction={alreadyOpen ? { labelKey: 'movement.inventory.ui.continue', onClick: onAlreadyOpen }
        : { labelKey: market ? 'movement.inventory.ui.market.start' : 'movement.inventory.ui.start', onClick: () => void submit(), disabled: state.kind === 'sending' }}>
      <div className="space-y-4">
        <FormStatus state={state} onRetry={retry} />
        <p className="text-body">{market ? t('market.startHint') : t('startHint')}</p>
      </div>
    </Screen>
  );
}
