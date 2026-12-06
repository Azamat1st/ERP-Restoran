// Ключ тревоги просрочки «Нужно к» (R28): одна тревога на заявку. Отдельный файл — его берут и проверка, и карточка заявки без цикла файлов.
import type { Id } from '@/domain/platform/types';

export const REQUEST_OVERDUE_KEY_PREFIX = 'request_overdue:';
export const requestOverdueKey = (requestId: Id) => `${REQUEST_OVERDUE_KEY_PREFIX}${requestId}`;
