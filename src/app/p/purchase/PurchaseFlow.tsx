'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { Product, Supplier } from '@/domain/catalog/types';
import type { BaseUnit, DomainError, Id } from '@/domain/platform/types';
import type { PurchaseBootstrap, PurchaseWarnings, SubmitPurchaseResult } from '@/domain/purchasing/types';
import { formPrice } from '@/domain/purchasing/paste';
import { computePurchaseWarnings } from '@/domain/purchasing/warnings';
import { ProductPicker } from '@/ui/kit/ProductPicker';
import { Screen } from '@/ui/kit/Screen';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { checkPurchaseAction, correctPurchaseAction, quickAddProductAction, quickAddSupplierAction } from '../actions';
import { PaymentSection, PhotoSection, ReceiptSection, SupplierSection, WhereSection, type Slot } from './FormParts';
import { LineRow } from './LineRow';
import { type PastedLine, PasteSheet } from './PasteSheet';
import { advanceLeft, buildInput, defaultPaymentMethod, type EditSeed, formErrors, fromTasks, MAX_LINES, newLine, priceFor, screenFor, sumOf, withPayment, type Header, type Kind, type Line } from './model';
import { Queued } from './Queued';
import { Review } from './Review';
import { Saved } from './Saved';
import { sendPurchase, ServerFailure } from './send';
import type { FormSnapshot, OfflineHooks } from './snapshot';

type Step = { name: 'form' } | { name: 'review'; duplicate: PurchaseWarnings['duplicate'] } | { name: 'saved'; result: SubmitPurchaseResult } | { name: 'queued' };
type Props = { bootstrap: PurchaseBootstrap; kind: Kind; taskIds: Id[]; supplierId: Id | null; edit: EditSeed | null; timeZone: string;
  offline?: OfflineHooks;
  /** Сеть и очередь над формой (OfflinePurchase). */ banner?: ReactNode };   // новая закупка: очередь, черновик с фото, «Открыть и исправить» (таск 08)
const UNITS: BaseUnit[] = ['kg', 'l', 'pcs'];
const errorKeys = (e: DomainError) => (e.fields && Object.keys(e.fields).length > 0 ? [...new Set(Object.values(e.fields))] : [e.messageKey]);
const EMPTY_HEADER: Header = { supplierId: null, toLocationId: '', invoiceNumber: '', noReceipt: false, receiptTotal: null, totalMismatchReason: '',
  deliveryDate: '', deliveryNote: '', paymentMethod: null, legalEntityId: null };

/** «+ Закупка», «+ Заказ поставщику» и «Исправить» (§8): один маршрут с шагами форма → проверка → «Сохранено»; введённое не стирается. */
export function PurchaseFlow({ bootstrap, kind, taskIds, supplierId, edit, timeZone, offline, banner }: Props) {
  const t = useTranslations('purchasing.ui');
  const tr = useTranslations();
  const router = useRouter();
  const seed = offline?.seed ?? null;
  const [idempotencyKey] = useState(() => seed?.idempotencyKey ?? crypto.randomUUID());
  const [initial] = useState(() => fromTasks(bootstrap, taskIds, kind));
  const [products, setProducts] = useState<Product[]>(() => [...bootstrap.products, ...(seed?.added.products ?? [])]);
  const [suppliers, setSuppliers] = useState<Supplier[]>(() => [...bootstrap.suppliers, ...(seed?.added.suppliers ?? [])]);
  const [header, setHeader] = useState<Header>(() => (seed ? withPayment(seed.header, kind) : null) ?? edit?.header ?? { ...EMPTY_HEADER, paymentMethod: defaultPaymentMethod(kind), toLocationId: initial.toLocationId,
    supplierId: supplierId && bootstrap.suppliers.some((s) => s.id === supplierId && s.isActive) ? supplierId : null });
  const [lines, setLines] = useState<Line[]>(seed?.lines ?? edit?.lines ?? initial.lines);
  const [slots, setSlots] = useState<Slot[]>(() => seed?.slots.map((s) => ({ ...s, restored: s.photo !== null }))
    ?? (kind === 'self' && !edit ? [{ id: 'photo-0', role: 'receipt', photo: null }] : []));
  const [pendingProduct, setPendingProduct] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false);
  const [step, setStep] = useState<Step>({ name: 'form' });
  const [errors, setErrors] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  // clientCreatedAt — момент первого «Сохранить»: и после «Открыть и исправить», и при повторном «Сохранить» (закупка была тогда).
  const firstSave = useRef<string | null>(offline?.firstSavedAt ?? null);

  const byId = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p])), [products]);
  const tasks = useMemo(() => Object.fromEntries(bootstrap.openTasks.map((x) => [x.id, x])), [bootstrap.openTasks]);
  const captured = slots.filter((s) => s.photo !== null);
  const photoRoles = edit ? edit.photos.map((p) => p.role) : captured.map((s) => s.role);
  const built = buildInput({ idempotencyKey, kind, header, lines, products: byId, photoRoles, clientCreatedAt: '' });
  const input = edit ? { ...built, photos: edit.photos } : built;
  const warnings = computePurchaseWarnings(input, { priceRefs: bootstrap.priceRefs, products: byId, tasks, thresholds: bootstrap.thresholds });
  // «В подотчёте останется» — из bootstrap, то есть и без сети; итог закупки — по чеку, иначе по строкам.
  const purchaseTotal = header.receiptTotal ?? lines.reduce<number | null>((sum, l) => { const v = sumOf(byId[l.productId], l); return sum === null || v === null ? null : sum + v; }, 0);
  const left = advanceLeft({ method: header.paymentMethod, balance: bootstrap.advance?.balance ?? null, total: lines.length > 0 ? purchaseTotal : 0 });
  const showKeys = (keys: string[]) => setErrors(keys.map((k) => tr(k)));
  const snapshot = (): FormSnapshot => {
    const knownP = new Set(bootstrap.products.map((p) => p.id));
    const knownS = new Set(bootstrap.suppliers.map((x) => x.id));
    return { idempotencyKey, kind, header, lines, slots, added: { products: products.filter((p) => !knownP.has(p.id)), suppliers: suppliers.filter((x) => !knownS.has(x.id)) } };
  };
  // Черновик с фото (история 36): каждый шаг ввода — в IndexedDB; первый рендер — ещё не ввод.
  const touched = useRef(seed !== null);
  useEffect(() => {
    if (!offline || edit) return;
    if (!touched.current) { touched.current = true; return; }
    offline.onSnapshot(snapshot());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- снимок пишется на изменение введённого
  }, [header, lines, slots, products, suppliers]);
  const showFailure = (error: unknown) => setErrors([error instanceof ServerFailure ? tr('errors.internal', { code: error.status }) : tr('purchasing.ui.err.network')]);

  const setLine = (key: string, next: Line) => setLines((ls) => ls.map((l) => (l.key === key ? next : l)));
  const addProduct = (product: Product) => setLines((ls) => (ls.length >= MAX_LINES ? ls
    : [...ls, newLine(product.id, priceFor(bootstrap, kind, header.supplierId, product.id))]));
  /** «Вставить из таблицы» (R39): строки дописываются в эту же форму, дальше обычный путь и `sendPurchase`; цены нет — как у «+ Товар». */
  const addPasted = (pasted: PastedLine[]) => setLines((ls) => [...ls, ...pasted.map((p) =>
    newLine(p.productId, formPrice(p, priceFor(bootstrap, kind, header.supplierId, p.productId)), { qty: { text: p.qtyText, unit: null } }))].slice(0, MAX_LINES));
  function pickSupplier(id: Id | null) {
    setHeader((h) => ({ ...h, supplierId: id }));
    if (id && kind === 'supplier_order') setLines((ls) => ls.map((l) => (l.price === null ? { ...l, price: priceFor(bootstrap, kind, id, l.productId) } : l)));
  }
  function repeatLast() {
    const last = header.supplierId ? bootstrap.lastBySupplier[header.supplierId] ?? [] : [];
    setLines(last.filter((l) => byId[l.productId]?.isActive).slice(0, MAX_LINES).map((l) =>
      newLine(l.productId, l.pricePerUnit ?? priceFor(bootstrap, kind, header.supplierId, l.productId), { qty: { text: String(l.qty), unit: l.unit ?? null } })));
  }
  async function createSupplier(name: string) {
    const r = await quickAddSupplierAction({ idempotencyKey: crypto.randomUUID(), name });
    if ('crash' in r) return setErrors([tr('errors.internal', { code: r.crash.requestId })]);
    if (!r.ok) return showKeys([r.error.messageKey]);
    setSuppliers((s) => [...s, { id: r.data.id, name, phone: null, note: null, isActive: true, needsReview: true }]);
    pickSupplier(r.data.id);
  }
  async function createProduct(baseUnit: BaseUnit) {
    const name = pendingProduct;
    setPendingProduct(null);
    if (!name) return;
    const r = await quickAddProductAction({ idempotencyKey: crypto.randomUUID(), name, baseUnit });
    if ('crash' in r) return setErrors([tr('errors.internal', { code: r.crash.requestId })]);
    if (!r.ok) return showKeys([r.error.messageKey]);
    const product: Product = { id: r.data.id, name, group: null, baseUnit, packUnits: [], isMeat: false, hasPieces: false,
      supplyLocationId: null, isActive: true, needsReview: true };
    setProducts((ps) => [...ps, product]);
    addProduct(product);
  }

  /** «Дальше»: правила формы, затем сервер — дубль и то, чего нет в кэше. Без сети дубль проверит сохранение. Исправление дубль не ищет. */
  async function next() {
    const local = formErrors({ kind, header, lines, products: byId, photoRoles, blocking: warnings.blocking });
    showKeys(local);
    if (local.length > 0) return;
    let duplicate: PurchaseWarnings['duplicate'] = null;
    if (!edit) {
      setBusy(true);
      try {
        const probe = { ...input, clientCreatedAt: new Date().toISOString(), photos: input.photos.map((ph) => ({ ...ph, fileId: crypto.randomUUID() })) };
        const r = await checkPurchaseAction(probe);
        if (!('crash' in r)) {
          if (!r.ok && r.error.fields?.photos === undefined) return showKeys(errorKeys(r.error));
          if (r.ok) duplicate = r.data.duplicate ?? null;
        }
      } catch {
        // нет сети — дубль проверит сервер при отправке
      } finally {
        setBusy(false);
      }
    }
    setStep({ name: 'review', duplicate });
    window.scrollTo(0, 0);
  }

  async function saveEdit(current: EditSeed) {
    const r = await correctPurchaseAction({ documentId: current.documentId, purchase: { ...input, clientCreatedAt: new Date().toISOString() },
      reason: reason.trim() || null });
    if ('crash' in r) return setErrors([tr('errors.internal', { code: r.crash.requestId })]);
    if (!r.ok) return showKeys(errorKeys(r.error));
    router.push(`/doc/${current.documentId}?tab=history`);
  }

  async function save() {
    setBusy(true);
    setErrors([]);
    try {
      if (edit) return await saveEdit(edit);
      if (!offline) throw new Error('новая закупка сохраняется только через очередь (OfflinePurchase)');
      const photos = captured.flatMap((s) => (s.photo ? [{ ...s.photo, role: s.role }] : []));
      firstSave.current ??= new Date().toISOString();
      const r = await sendPurchase({ ...input, clientCreatedAt: firstSave.current }, photos,
        { userId: offline.userId, draftKey: offline.draftKey, form: snapshot() });
      if (r.state === 'sent') setStep({ name: 'saved', result: r.result });
      else if (r.state === 'queued') setStep({ name: 'queued' });
      else {
        showKeys(errorKeys(r.error));
        if (r.error.code === 'VALIDATION') setStep({ name: 'form' });
      }
    } catch (error) {
      showFailure(error);
    } finally {
      setBusy(false);
    }
  }

  const screen = screenFor(kind, edit);
  if (step.name === 'saved') {
    return <Screen {...screen} primaryAction={{ labelKey: 'purchasing.ui.saved.home', href: '/p' }}>{banner}<Saved kind={kind} result={step.result} /></Screen>;
  }
  if (step.name === 'queued') {
    return <Screen {...screen} primaryAction={{ labelKey: 'purchasing.ui.saved.home', href: '/p' }}>{banner}<Queued kind={kind} userId={offline?.userId ?? ''} idempotencyKey={idempotencyKey} /></Screen>;
  }
  if (step.name === 'review') {
    return (
      <Screen {...screen} primaryAction={{ labelKey: 'purchasing.ui.review.save', onClick: () => void save(), disabled: busy }}>
        {banner}
        <Review kind={kind} header={header} lines={lines} products={byId} photos={captured} warnings={warnings} duplicate={step.duplicate}
          supplierName={suppliers.find((s) => s.id === header.supplierId)?.name ?? ''} toName={bootstrap.locations.find((l) => l.id === header.toLocationId)?.name ?? ''}
          currencySymbol={bootstrap.currencySymbol} timeZone={timeZone} busy={busy} errors={errors} editing={edit !== null} reason={reason}
          onReason={setReason} onBack={() => setStep({ name: 'form' })} />
      </Screen>
    );
  }
  return (
    <Screen {...screen} primaryAction={{ labelKey: 'purchasing.ui.form.next', onClick: () => void next(), disabled: busy }}>
      {banner}
      <div className="space-y-6">
      <SupplierSection suppliers={suppliers} recentIds={Object.keys(bootstrap.lastBySupplier)} supplierId={header.supplierId}
        canRepeat={!edit && !!header.supplierId && (bootstrap.lastBySupplier[header.supplierId]?.length ?? 0) > 0}
        onPick={pickSupplier} onCreate={(name) => void createSupplier(name)} onRepeat={repeatLast} />
      <WhereSection order={kind === 'supplier_order'} header={header} locations={bootstrap.locations} onChange={setHeader} />
      <section className="space-y-3">
        <h2 className="text-h2">{t('form.lines', { count: lines.length })}</h2>
        <ul className="space-y-3">
          {lines.map((l, i) => (
            <LineRow key={l.key} index={i} line={l} product={byId[l.productId]} warning={warnings.lines.find((w) => w.index === i)}
              priceRef={bootstrap.priceRefs[l.productId]} currencySymbol={bootstrap.currencySymbol} onChange={(nextLine) => setLine(l.key, nextLine)} onRemove={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} />
          ))}
        </ul>
        {lines.length < MAX_LINES && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-body font-semibold">{t('form.addProduct')}</h3>
              {/* Только на компьютере (R39): на телефоне кнопки нет. */}
              <div className="hidden lg:block"><button type="button" className={SECONDARY_BUTTON} onClick={() => setPasting(true)}>{t('paste.open')}</button></div>
            </div>
            <ProductPicker products={products.filter((p) => p.isActive)} frequentIds={bootstrap.frequentProductIds} onPick={addProduct} onCreateNew={setPendingProduct} />
            <PasteSheet open={pasting} onClose={() => setPasting(false)} products={products.filter((p) => p.isActive)} room={MAX_LINES - lines.length}
              currencySymbol={bootstrap.currencySymbol} onAdd={addPasted} />
          </div>
        )}
        {pendingProduct && (
          <div className="space-y-2 rounded-card bg-white p-4">
            <p className="text-body">{t('form.newProductUnit', { name: pendingProduct })}</p>
            <div className="flex flex-wrap gap-2">
              {UNITS.map((u) => <button key={u} type="button" className={SECONDARY_BUTTON} onClick={() => void createProduct(u)}>{tr(`common.unit.${u}`)}</button>)}
              <button type="button" className={SECONDARY_BUTTON} onClick={() => setPendingProduct(null)}>{t('form.cancel')}</button>
            </div>
          </div>
        )}
      </section>
      {kind === 'self' && <ReceiptSection header={header} total={warnings.total} currencySymbol={bootstrap.currencySymbol} onChange={setHeader} />}
      <PaymentSection header={header} suppliers={suppliers} legalEntities={bootstrap.legalEntities ?? []} advance={bootstrap.advance ?? null}
        left={left} currencySymbol={bootstrap.currencySymbol} timeZone={timeZone} onChange={setHeader} />
      {kind === 'self' && !edit && <PhotoSection slots={slots} onChange={setSlots} />}
      {edit && edit.photos.length > 0 && <p className="text-body text-ink-muted">{t('edit.photosKept', { count: edit.photos.length })}</p>}
      {errors.length > 0 && <ul role="alert" className="space-y-1 text-body text-red-text">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      </div>
    </Screen>
  );
}
