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
