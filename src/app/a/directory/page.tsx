import { redirect } from 'next/navigation';

/** Старый адрес «Справочников» (U-43): теперь «Доступы» (`/a/directory/users`). */
export default function DirectoryIndex(): never {
  redirect('/a/directory/users');
}
