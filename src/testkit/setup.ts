import { afterAll } from 'vitest';
import { closeDb } from '@/db/client';
import { initDomain } from '@/domain/init';

// Тесты, как и старт сервера, регистрируют виды тревог и фоновые проверки (правило границ 7).
initDomain();

afterAll(async () => {
  await closeDb();
});
