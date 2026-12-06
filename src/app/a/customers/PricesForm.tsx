'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import type { Id, Locale, Money } from '@/domain/platform/types';
import type { CustomerPriceLine, CustomerPrices } from '@/domain/sales/types';
import { formatDate, formatDateTime, formatMoney } from '@/i18n/format';
import { EmptyState } from '@/ui/kit/EmptyState';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { ListCard } from '@/ui/kit/ListCard';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { ProductPicker } from '@/ui/kit/ProductPicker';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { Tag } from '@/ui/kit/Tag';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { setCustomerPricesAction } from './actions';

const FORM_ID = 'customer-prices-form';
/** Строка правки: `original` — утверждённая цена (`undefined` — товар добавлен сейчас), `removed` — «снять с продажи». */
type Row = { productId: Id; name: string; price: Money | null; original: Money | null | undefined; removed: boolean };
type Props = { data: CustomerPrices; currencySymbol: string; locale: Locale; timeZone: string };

/** Цены покупателю: учредитель правит и утверждает с датой начала; гл. бухгалтер видит без правки. */
export function PricesForm(props: Props) {
  const t = useTranslations('sales.prices');
  const { data, locale, timeZone } = props;
  const money = (v: Money) => formatMoney(v, { locale, symbol: props.currencySymbol });
  const last = data.lastChange
    ? <p className="text-small text-ink-muted">{t('last', { date: formatDateTime(data.lastChange.at, { locale, timeZone }), name: data.lastChange.byName ?? '' })}</p>
    : null;
  if (data.canEdit) return <EditPrices {...props} money={money} last={last} />;
  const meta = (l: CustomerPriceLine) => {
    if (l.upcoming) {
      const date = formatDate(l.upcoming.validFrom);
      return l.upcoming.price === null ? t('upcomingRemoved', { date }) : t('upcoming', { date, amount: money(l.upcoming.price) });
    }
    return l.validFrom ? `${t('validFrom')} ${formatDate(l.validFrom)}` : '';
  };
  return (
    <Screen titleKey="sales.prices.title" titleValues={{ name: data.customer.name }} backHref={`/a/customers/${data.customer.id}`}>
      <div className="flex flex-col gap-2">
        <p className="text-small text-ink-muted">{t('readOnly')}</p>
        {last}
        {data.lines.length === 0 ? <EmptyState titleKey="sales.prices.empty" /> : data.lines.map((l) => (
          <ListCard key={l.productId} title={l.productName} meta={meta(l)} value={l.price === null ? (l.validFrom ? t('removed') : '—') : money(l.price)} />
        ))}
      </div>
    </Screen>
  );
}

const rowsOf = (lines: CustomerPriceLine[]): Row[] => lines.map((l) => {
  const shown = l.upcoming ? l.upcoming.price : l.price;
  return { productId: l.productId, name: l.productName, price: shown, original: shown, removed: false };
});
const isChanged = (r: Row) => (r.removed ? r.original !== undefined && r.original !== null : r.price !== null && r.price !== r.original);

function EditPrices({ data, currencySymbol, money, last }: Props & { money: (v: Money) => string; last: ReactNode }) {
  const t = useTranslations('sales.prices');
  const router = useRouter();
  const backHref = `/a/customers/${data.customer.id}`;
  const products = data.products ?? [];
  const purchase = new Map(products.map((p) => [p.id, p.purchasePrice]));
  const [rows, setRows] = useState<Row[]>(() => rowsOf(data.lines));
  const [validFrom, setValidFrom] = useState(data.today);
  const [picking, setPicking] = useState(false);
  const [filled, setFilled] = useState(0);
  const { state, submit, retry, fieldError } = useSubmit((idempotencyKey) => setCustomerPricesAction({
    idempotencyKey, customerId: data.customer.id, validFrom,
    lines: rows.filter(isChanged).map((r) => ({ productId: r.productId, price: r.removed ? null : r.price })),
  }), { onDone: () => { router.push(backHref); router.refresh(); } });
  const patch = (id: Id, p: Partial<Row>) => setRows((all) => all.map((r) => (r.productId === id ? { ...r, ...p } : r)));
  const remove = (r: Row) => (r.original === undefined ? setRows((all) => all.filter((x) => x.productId !== r.productId)) : patch(r.productId, { removed: true }));
  const fillPurchase = () => {
    setRows((all) => all.map((r) => (r.price === null && !r.removed ? { ...r, price: purchase.get(r.productId) ?? null } : r)));
    setFilled((n) => n + 1);
  };
  const available = products.filter((p) => !rows.some((r) => r.productId === p.id));
  return (
    <Screen titleKey="sales.prices.title" titleValues={{ name: data.customer.name }} backHref={backHref}
      primaryAction={{ labelKey: 'sales.prices.approve', form: FORM_ID, disabled: state.kind === 'sending' }}>
      <FormStatus state={state} onRetry={retry} />
      <form id={FORM_ID} noValidate className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {last}
        <label className="block space-y-1">
          <span className="text-small font-semibold text-ink">{t('validFrom')}</span>
          <input name="validFrom" type="date" min={data.today} value={validFrom} className={INPUT} aria-invalid={fieldError('validFrom') ? true : undefined}
            onChange={(e) => setValidFrom(e.target.value)} />
          <FieldError messageKey={fieldError('validFrom')} />
        </label>
        {rows.length === 0 && <p className="text-body text-ink-muted">{t('emptyEdit')}</p>}
        {rows.map((r) => {
          const p = purchase.get(r.productId);
          return (
            <div key={r.productId} className="space-y-2 rounded-card bg-white p-4 text-ink" data-testid="price-row">
              <div className="flex items-start justify-between gap-3">
                <span className="text-body font-semibold">{r.name}</span>
                {!r.removed && <button type="button" className="min-h-row text-small font-semibold underline" onClick={() => remove(r)}>{t('remove')}</button>}
              </div>
              <p className="text-small text-ink-muted">{p === null || p === undefined ? t('noPurchase') : t('purchase', { amount: money(p) })}</p>
              {r.removed ? <Tag>{t('removed')}</Tag> : (
                <MoneyInput key={`${r.productId}-${filled}`} name={`price-${r.productId}`} label={t('price')} value={r.price} currencySymbol={currencySymbol}
                  onChange={(price) => patch(r.productId, { price })} />
              )}
            </div>
          );
        })}
        <FieldError messageKey={fieldError('lines')} />
        {picking ? (
          <ProductPicker products={available} onPick={(product) => {
            setPicking(false);
            setRows((all) => [...all, { productId: product.id, name: product.name, price: null, original: undefined, removed: false }]);
          }} />
        ) : (
          <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => setPicking(true)}>{t('addProduct')}</button>
        )}
        <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={fillPurchase}>{t('fillPurchase')}</button>
        {state.kind === 'invalid' && state.error.messageKey && !Object.keys(state.error.fields ?? {}).length && <FieldError messageKey={state.error.messageKey} />}
      </form>
    </Screen>
  );
}
