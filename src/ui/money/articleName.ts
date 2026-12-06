/** Имя статьи для показа: системная (есть `systemCode`) — по ключу словаря `money.refs.systemName.<code>`, остальные — как в базе. Одно правило для экранов; отчёты — `localizeArticleRows` в домене. */
export type ArticleLike = { name: string; systemCode?: string | null };
type Translate = (key: string) => string;

export const articleLabel = (t: Translate, a: ArticleLike): string => (a.systemCode ? t(`money.refs.systemName.${a.systemCode}`) : a.name);

/** Копия списка с показываемым именем в `name`: для клиентских форм, которым словарь модуля недоступен. */
export const withArticleLabels = <T extends ArticleLike>(t: Translate, list: readonly T[]): T[] => list.map((a) => ({ ...a, name: articleLabel(t, a) }));
