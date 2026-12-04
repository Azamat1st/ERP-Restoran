import { cookies } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { LOCALE_COOKIE, resolveLocale } from './locale';
import { loadMessages } from './messages';

// Язык без префикса в адресе (§1): берётся из cookie `locale`, по умолчанию ru.
export default getRequestConfig(async () => {
  const locale = resolveLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  // Даты показываются в часовом поясе бизнеса: экраны передают settings.timezone в src/i18n/format.ts явно.
  return { locale, messages: await loadMessages(locale), timeZone: 'UTC' };
});
