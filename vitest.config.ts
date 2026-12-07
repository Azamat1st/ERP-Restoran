import { defineConfig } from 'vitest/config';
import path from 'node:path';

try {
  process.loadEnvFile('.env');
} catch {
  // .env необязателен: ключи могут прийти из окружения
}

const root = import.meta.dirname;

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(root, 'src'),
      'server-only': path.resolve(root, 'src/testkit/empty-module.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    fileParallelism: false,
    globalSetup: ['src/testkit/global-setup.ts'],
    setupFiles: ['src/testkit/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      DATABASE_URL: process.env.DATABASE_URL_TEST ?? '',
      UPLOAD_DIR: path.resolve(root, '.data/test-uploads'),
      APP_URL: process.env.APP_URL ?? 'http://localhost:3000',
      LOG_LEVEL: 'warn',
      PAYROLL_HASH_KEY: 'test-payroll-hash-key-0123456789',
      HR_FILES_KEY: 'dml0ZXN0LWhyLWZpbGVzLWtleS0wMTIzNDU2Nzg5YWI=', // тестовый ключ кадровых файлов (32 байта в base64), не боевой
    },
    coverage: {
      provider: 'v8',
      include: ['src/domain/**'],
      exclude: ['src/domain/**/*.test.ts'],
      reporter: ['text-summary', 'html'],
    },
  },
});
