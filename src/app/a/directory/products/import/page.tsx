import { adminCtx } from '@/ui/identity/server';
import { ImportForm } from './ImportForm';

/** Загрузка товаров из Excel (§6, история 9): шаблон, предпросмотр с ошибками по строке и колонке, запись. */
export default async function ProductImportPage() {
  const ctx = await adminCtx();
  if (!ctx) return null;
  return <ImportForm />;
}
