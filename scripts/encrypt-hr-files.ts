// npm run files:encrypt-hr — шифрует кадровые файлы, загруженные до R53 (окружение как у сервера: DATABASE_URL, UPLOAD_DIR, HR_FILES_KEY).
// Запускать один раз после выкатки с ключом; повторный запуск безопасен — берёт только незашифрованные строки. Ключ не печатается.
// Без явно заданного HR_FILES_KEY (при любом NODE_ENV) или с ключом, которым не открывается уже зашифрованный файл, — выход 1, ничего не тронуто.
import { closeDb } from '@/db/client';
import { encryptPlainHrFiles } from '@/domain/files/encryptHr';
import { assertConfig } from '@/domain/platform/config';

async function main(): Promise<void> {
  assertConfig();
  const { encrypted, missing } = await encryptPlainHrFiles(process.env);
  console.log(`Зашифровано кадровых файлов: ${encrypted}; не найдено на диске: ${missing}`);
}

main()
  .then(() => closeDb())
  .catch(async (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    await closeDb();
    process.exit(1);
  });
