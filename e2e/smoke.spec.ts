import { expect, test } from '@playwright/test';

test('GET /api/health → { ok: true, db: true }', async ({ request }) => {
  const response = await request.get('/api/health');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true, db: true });
});

test('манифест PWA: «ERP», standalone, start_url /, значки 192 и 512 отдаются', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const manifest = await (await request.get(href!)).json();
  expect(manifest).toMatchObject({ name: 'ERP', display: 'standalone', start_url: '/' });
  expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes).sort()).toEqual(['192x192', '512x512']);
  for (const icon of manifest.icons as { src: string }[]) {
    const image = await request.get(icon.src);
    expect(image.status()).toBe(200);
    expect(image.headers()['content-type']).toContain('image/png');
  }
});

test('первый запрос ставит cookie did: HttpOnly, на год', async ({ page, context }) => {
  await page.goto('/');
  const did = (await context.cookies()).find((cookie) => cookie.name === 'did');
  expect(did?.httpOnly).toBe(true);
  expect(did!.expires - Date.now() / 1000).toBeGreaterThan(360 * 24 * 3600);
});

test('не-GET запрос к /api с cookie и чужим Origin отклоняется 403', async ({ request }) => {
  const response = await request.post('/api/health', { headers: { cookie: 'did=x', origin: 'https://evil.example' } });
  expect(response.status()).toBe(403);
  expect((await response.json()).error.code).toBe('FORBIDDEN');
});

test('«Нет доступа» со ссылкой на главную', async ({ page }) => {
  await page.goto('/no-access');
  await expect(page.getByRole('heading', { name: 'Нет доступа' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'На главную' })).toHaveAttribute('href', '/');
});

// Знакомство включено (`enableTourFor`): в остальных спеках оно выключено. Критерий «Из ревью 21»: главная → раздел → «?».
test.describe('знакомство с платформой включено', () => {
  test.beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
    process.env.UPLOAD_DIR = '.data/e2e-uploads';
    const { resetE2eDb } = await import('./support/db');
    const { makeWorld } = await import('../src/testkit');
    await resetE2eDb();
    await makeWorld();
  });
  test.afterAll(async () => {
    const { closeDb } = await import('../src/db/client');
    await closeDb();
  });

  test('экскурсия главной → раздел → «?» → «Пройти экскурсию раздела»', async ({ page }) => {
    const { enableTourFor } = await import('./support/db');
    const { WORLD_PASSWORD } = await import('../src/testkit');
    await enableTourFor('rest1');
    await page.goto('/login');
    await page.getByLabel('Логин').fill('rest1');
    await page.getByLabel('Пароль').fill(WORLD_PASSWORD);
    await page.getByRole('button', { name: 'Войти' }).click();
    const layer = page.locator('[data-tour-layer]');
    await expect(layer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(layer).toHaveCount(0);

    await page.goto('/l/report');
    await expect(layer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(layer).toHaveCount(0);

    await page.getByRole('button', { name: /^Справка/ }).first().click();
    await expect(page.getByTestId('help-buttons')).toBeVisible();
    await page.getByRole('button', { name: 'Пройти экскурсию раздела' }).click();
    await expect(layer).toBeVisible();
  });
});
