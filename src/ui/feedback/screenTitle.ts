const SEPARATOR = ' — ';

/** Экран в предложении хранится как «<адрес> — <заголовок>» (AdminSendButton); админу — только название, без адреса (U.3.7, строка 36). */
export function screenTitle(stored: string): string {
  const at = stored.indexOf(SEPARATOR);
  return at < 0 ? '' : stored.slice(at + SEPARATOR.length).trim();
}
