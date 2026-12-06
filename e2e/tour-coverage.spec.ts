import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 32 (U-47): обход всех разделов реестра по ролям — у каждой кнопки с `data-tour` на экране есть объяснение
// (`help.<раздел>.btn.<цель>` или общее `help.common.btn.<цель>`), список исключений пуст. Идёт на phone и desktop.
// База засеяна: строки выписки, заявка на оплату, выплата учредителю на подписи, открытые смены — кнопки, которые видны только при данных.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';
test.setTimeout(240_000);

type Tree = Record<string, Record<string, Record<string, string>> | undefined>;
const helpOf = (locale: 'ru' | 'uz') => JSON.parse(readFileSync(`messages/${locale}/help.json`, 'utf8')) as Tree;
// Логин мира → роль в реестре.
const WALKERS = [['admin', 'admin'], ['chief', 'chief_accountant'], ['ipacc', 'ip_accountant'], ['cashman', 'cash_manager'], ['rest1', 'point_manager'], ['purchaser', 'purchaser'], ['warehouse', 'warehouse_receiver'], ['cex', 'cex_receiver'], ['admin2', 'admin']] as const;
let password = '';
// Якоря главных экранов объясняет экскурсия главной (`tour.*`, её полноту проверяет steps.test.ts), а не экскурсия раздела.
const HOME_ANCHORS = new Set(['today', 'action-row', 'kpi', 'indicators', 'in-transit', 'switcher']);
const isHomeAnchor = (target: string, navIds: Set<string>) => HOME_ANCHORS.has(target) || target.startsWith('tile-') || navIds.has(target);

// Выполняется в браузере: якоря `data-tour` экрана раздела и кнопки без якоря (ни на себе, ни у предка; строки списка не считаются).
const ANCHOR_SELECTORS = { buttons: 'button, [role="button"], [type="submit"], a[class*="rounded-btn"], a[class*="rounded-full"]', skip: 'nav, aside, [data-tour-layer], [data-tour], tr, li, [role="row"], [role="listitem"], nextjs-portal' };
function scanScreen(sel: { buttons: string; skip: string }) {
  const visible = (el: HTMLElement) => el.getClientRects().length > 0;
  const targets = [...new Set([...document.querySelectorAll<HTMLElement>('[data-tour]')]
    .filter((el) => visible(el) && !el.closest('nav, aside, [data-tour-layer]')).map((el) => el.dataset.tour ?? '').filter(Boolean))];
  const bare = [...new Set([...document.querySelectorAll<HTMLElement>(sel.buttons)].filter((el) => visible(el) && !el.closest(sel.skip))
    .map((el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40) || `<${el.tagName.toLowerCase()}>`))];
  return { bare, targets };
}

/** Данные денежных экранов: выписка со строками (разобрать, повтор), заявка на оплату, выплата учредителю на подписи. */
async function seedMoneyData(w: Awaited<ReturnType<typeof import('../src/testkit').makeWorld>>) {
  const { randomUUID } = await import('node:crypto');
  // Виды тревог нужны командам домена в процессе Playwright; регистрируем только недостающие (другие спеки в общем воркере уже регистрируют свои).
  const { alertTypeDef } = await import('../src/domain/alerts/registry');
  if (!alertTypeDef('account_balance_mismatch')) (await import('../src/domain/bank/register')).register();
  if (!alertTypeDef('founder_payout')) (await import('../src/domain/money/founders/register')).registerFounders();
  const { MONEY_WORLD_LEGAL_ENTITY_IDS } = await import('../src/testkit');
  const { getDb } = await import('../src/db/client');
  const { bankAccounts } = await import('../src/db/schema');
  const { eq } = await import('drizzle-orm');
  const { uploadStatement } = await import('../src/domain/bank');
  const { postOpeningBalance } = await import('../src/domain/money');
  const { createFounderPayout } = await import('../src/domain/money/founders');
  const { createPaymentRequest } = await import('../src/domain/payables');
  const ok = <T extends { ok: boolean }>(r: T, what: string): T => { if (!r.ok) throw new Error(`seed ${what}: ${JSON.stringify(r)}`); return r; };
  const [acc] = await getDb().select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, MONEY_WORLD_LEGAL_ENTITY_IDS.ip1)).limit(1);
  const docs = [['1', '5000.00', 'ООО Мясо Заготовка', '7700000011', 'Оплата за мясо'], ['2', '5000.00', 'ООО Мясо Заготовка', '7700000011', 'Оплата за мясо'], ['3', '12000.00', 'ООО Мука Заготовка', '7700000022', 'Оплата за муку']];
  const text = ['1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'Отправитель=Заготовка', 'СекцияРасчСчет', 'ДатаНачала=01.12.2026', 'ДатаКонца=07.12.2026',
    `РасчСчет=${acc.accountNumber}`, 'НачальныйОстаток=100000.00', 'ВсегоПоступило=0.00', 'ВсегоСписано=22000.00', 'КонечныйОстаток=78000.00', 'КонецРасчСчет',
    ...docs.flatMap(([n, amount, name, inn, purpose]) => ['СекцияДокумент=Платежное поручение', `Номер=${n}`, 'Дата=03.12.2026', `Сумма=${amount}`, `ПлательщикСчет=${acc.accountNumber}`,
      'ПлательщикИНН=0000000001', 'Плательщик1=ИП Заготовка', 'ПолучательСчет=40702810000000000001', `ПолучательИНН=${inn}`, `Получатель1=${name}`, 'ДатаСписано=03.12.2026',
      `НазначениеПлатежа=${purpose}`, 'КонецДокумента']), 'КонецФайла', ''].join('\r\n');
  ok(await uploadStatement(w.ctx.ipacc, { bytes: new TextEncoder().encode(text), format: '1c', fileName: 'tour.txt', accountId: null }), 'statement');
  ok(await createPaymentRequest(w.ctx.rest1, { idempotencyKey: randomUUID(), payeeName: 'ООО Мука Большая', amount: 50_000_000, legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1,
    locationId: w.loc.rest1, purpose: 'Партия муки', dueDate: '2026-12-20' }), 'request');
  ok(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'main_cash' }, amount: 500_000_000 }), 'opening');
  ok(await createFounderPayout(w.ctx.chief, { idempotencyKey: randomUUID(), amount: 40_000_000, payeeUserId: w.ctx.admin.actor.userId, source: 'main_cash' }), 'payout');
}

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  await seedMoneyData(w);
});
test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

for (const locale of ['ru', 'uz'] as const) for (const [login, role] of WALKERS) {
  test(`каждая кнопка объяснена: ${login} (${locale})`, async ({ page }) => {
    const { NAV_ITEMS } = await import('../src/ui/nav/registry');
    const help = helpOf(locale);
    await signIn(page, login, password);
    await page.context().addCookies([{ name: 'locale', value: locale, url: 'http://localhost:3100' }]);
    const homeIds = new Set(NAV_ITEMS.map((i) => i.id));
    const missing: string[] = [];
    for (const item of NAV_ITEMS.filter((i) => i.ready && (!i.roles || i.roles.includes(role as never)))) {
      await page.goto(item.href);
      // Раздел, закрытый правом `can()` для этой роли, заголовка не рисует: его кнопок нет, обходить нечего.
      const isOpen = await page.locator('h1').first().waitFor({ timeout: 8000 }).then(() => true, () => false);
      if (!isOpen) continue;
      await page.waitForTimeout(300); // якоря по подписи ставятся после отрисовки
      const { bare, targets } = await page.evaluate(scanScreen, ANCHOR_SELECTORS);
      for (const label of bare) missing.push(`${item.id} ${item.href}: без data-tour «${label}»`);
      for (const target of targets.filter((t) => !isHomeAnchor(t, homeIds))) {
        if (!help[item.id]?.btn?.[target] && !help.common?.btn?.[target]) missing.push(`${item.id} ${item.href}: ${target}`);
      }
    }
    // Экраны операций точки (не пункты меню): кнопки и «Что здесь» берутся из `help.op_*`.
    const { POINT_OPERATIONS } = await import('../src/app/l/operations');
    const { OPERATION_HELP } = await import('../src/ui/nav/navFor');
    const operations = role === 'point_manager' ? POINT_OPERATIONS.restaurant : role === 'warehouse_receiver' ? POINT_OPERATIONS.warehouse : [];
    for (const op of operations) {
      const opId = OPERATION_HELP.find(([prefix]) => op.href.startsWith(prefix))?.[1];
      if (!opId) continue;
      await page.goto(op.href);
      await page.locator('h1').first().waitFor({ timeout: 8000 }).catch(() => undefined);
      await page.waitForTimeout(300);
      if (!help[opId]?.what) missing.push(`${opId} ${op.href}: нет «Что здесь»`);
      const { bare, targets } = await page.evaluate(scanScreen, ANCHOR_SELECTORS);
      for (const label of bare) missing.push(`${opId} ${op.href}: без data-tour «${label}»`);
      for (const target of targets) if (!help[opId]?.btn?.[target] && !help.common?.btn?.[target]) missing.push(`${opId} ${op.href}: ${target}`);
    }
    expect(missing, 'кнопки без объяснения').toEqual([]);
  });
}
