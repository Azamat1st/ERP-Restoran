/** Название как показывается: без пробелов по краям и двойных пробелов. */
export const displayName = (name: string) => String(name ?? '').trim().replace(/\s+/g, ' ');
/** Ключ уникальности: то же без учёта регистра (§6). */
export const normName = (name: string) => displayName(name).toLowerCase();
