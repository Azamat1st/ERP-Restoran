import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 13, колонка «Приёмка» U-13 – U-17: главное на главной точки видно на телефоне без прокрутки —
// чёрная карточка, строка действия и первая плитка целиком во вьюпорте (Pixel 7).
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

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

async function expectInViewport(page: Page, locator: ReturnType<Page['locator']>, what: string) {
  const box = await locator.boundingBox();
  const height = page.viewportSize()!.height;
  expect(box, `${what}: нет на странице`).not.toBeNull();
  expect(box!.y, `${what}: выше вьюпорта`).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height, `${what}: ниже низа экрана (${height}px)`).toBeLessThanOrEqual(height);
}

// У склада строка действия — «Собрать заявку»: без заявок в очереди её нет, поэтому её проверяет только ресторан.
for (const [login, hasAction] of [['rest1', true], ['warehouse', false]] as const) {
  test(`телефон: главная ${login} — карточка, строка действия и плитка без прокрутки`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'только телефон');
    await signIn(page, login, password);
    await page.goto('/l');
    await expectInViewport(page, page.getByTestId('home-card'), 'карточка');
    if (hasAction) await expectInViewport(page, page.locator('[data-tour="action-row"]'), 'строка действия');
    await expectInViewport(page, page.locator('[data-testid^="section-"]').first(), 'первая плитка');
  });
}
