import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 33, U-44: обход всех пунктов «Разделов» каждой роли на 360 и 320 px — страница не шире экрана, заголовок виден,
// фокус клавиатуры не уходит под закреплённые панели (шапка, нижнее меню). Телефонный проект: на рабочем столе нечего проверять.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ timeout: 600_000 });

const WIDTHS = [360, 320] as const;
const TAB_PRESSES = 4;
// Экраны заявок и кассы, которые «Разделы» могут не перечислять, обходим явно.
const EXTRA_PATHS: Record<string, readonly string[]> = {
  purchaser: ['/p/requests'],
  rest1: ['/l/debts?tab=requests'],
  ipacc: ['/ip'],
};
const LOGINS = ['admin', 'chief', 'ipacc', 'cashman', 'rest1', 'market', 'purchaser', 'warehouse', 'cex'] as const;
let password = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  await makeWorld();
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

/** Фокус, перекрытый закреплённой панелью, — то, что пользователь не видит, нажимая Tab. */
async function coveredFocus(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!active || active === document.body) return null;
    const box = active.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return null;
    for (const panel of document.querySelectorAll('header, nav, aside, footer')) {
      if (panel.contains(active)) continue;
      const position = getComputedStyle(panel).position;
      if (position !== 'fixed' && position !== 'sticky') continue;
      const p = panel.getBoundingClientRect();
      const overlapX = Math.min(box.right, p.right) - Math.max(box.left, p.left);
      const overlapY = Math.min(box.bottom, p.bottom) - Math.max(box.top, p.top);
      if (overlapX > 1 && overlapY > 1) return `${active.tagName} «${(active.textContent ?? '').trim().slice(0, 30)}» под ${panel.tagName}`;
    }
    return null;
  });
}

for (const login of LOGINS) {
  test(`${login}: все пункты «Разделов» на 360 и 320 px`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'только телефон');
    await signIn(page, login, password);
    await page.goto('/sections');
    const hrefs = await page.getByTestId('sections').locator('a[data-testid^="section-"]').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
    const paths = [...new Set([...hrefs, ...(EXTRA_PATHS[login] ?? [])])];
    expect(paths.length, login).toBeGreaterThan(0);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 740 });
      for (const href of paths) {
        const where = `${login} ${href} @${width}`;
        const response = await page.goto(href);
        expect(response?.status(), where).toBeLessThan(400);
        await expect.soft(page.locator('h1').first(), `${where}: заголовок`).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect.soft(overflow, `${where}: страница шире экрана на ${overflow}px`).toBeLessThanOrEqual(0);
        // Таск 36: сырых дат `2026-12-05` на экране нет (поля ввода даты не в счёт: их значение не попадает в innerText).
        const rawDates = await page.evaluate(() => document.body.innerText.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []);
        expect.soft(rawDates, `${where}: сырые даты на экране`).toEqual([]);
        for (let i = 0; i < TAB_PRESSES; i += 1) {
          await page.keyboard.press('Tab');
          expect.soft(await coveredFocus(page), `${where}: фокус под панелью`).toBeNull();
        }
      }
    }
  });
}
