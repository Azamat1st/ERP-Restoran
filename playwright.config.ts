import { defineConfig, devices } from '@playwright/test';

try {
  process.loadEnvFile('.env');
} catch {
  // .env необязателен: ключи могут прийти из окружения
}

const PORT = 3100;
const BASE_URL = `http://localhost:${PORT}`;
// Спеки зовут домен в своём процессе, сервер — в своём: ключ хэшей у них общий.
process.env.PAYROLL_HASH_KEY ??= 'e2e-payroll-hash-key-0123456789';
// Ключ кадровых файлов (32 байта в base64): next start — production, без ключа сервер не стартует.
process.env.HR_FILES_KEY ??= 'ZTJlLWhyLWZpbGVzLWtleS0wMTIzNDU2Nzg5YWJjZGU=';
const E2E_DATABASE_URL = process.env.DATABASE_URL_E2E;
if (!E2E_DATABASE_URL) throw new Error('Не задан ключ окружения DATABASE_URL_E2E (см. .env.example)');

// e2e идут на прод-сборке и базе erp_e2e (§2, §18). Сборка и e2e — строго по одной: не запускать под живым сервером.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: BASE_URL, trace: 'retain-on-failure' },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } } },
  ],
  webServer: {
    command: `npm run db:migrate && npm run build && npm run start -- -p ${PORT}`,
    url: BASE_URL,
    timeout: 300_000,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: E2E_DATABASE_URL,
      APP_URL: BASE_URL,
      UPLOAD_DIR: '.data/e2e-uploads',
      COOKIE_SECURE: 'false',
      LOG_LEVEL: 'warn',
      PAYROLL_HASH_KEY: process.env.PAYROLL_HASH_KEY,
      HR_FILES_KEY: process.env.HR_FILES_KEY,
    },
  },
});
