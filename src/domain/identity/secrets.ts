import { hash, verify } from '@node-rs/argon2';

// Пароли и PIN — argon2id (алгоритм @node-rs/argon2 по умолчанию). Сами секреты никогда не пишутся в лог.
export function hashSecret(secret: string): Promise<string> {
  return hash(secret);
}

/** Хэш для сверки, когда учётки нет: время ответа не выдаёт, существует ли логин. */
let dummy: Promise<string> | null = null;
function dummyHash(): Promise<string> {
  dummy ??= hash('dummy-password-for-timing');
  return dummy;
}

export async function verifySecret(storedHash: string | null, secret: string): Promise<boolean> {
  const target = storedHash ?? (await dummyHash());
  const valid = await verify(target, secret).catch(() => false); // битый хэш — просто «не подошло»
  return storedHash !== null && valid;
}
