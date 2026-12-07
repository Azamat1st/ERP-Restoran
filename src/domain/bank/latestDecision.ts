// Статус строки выписки — её последнее решение. Лист без импортов модуля: его подключают и чужие запросы на чтение (плановые платежи).
import { sql } from 'drizzle-orm';
import { bankLines } from '@/db/schema';

/** id последнего решения по строке `bank_lines` внешнего запроса; алиас внутри — `ld_`, фрагмент подключается в чужие запросы. */
export const latestDecisionIdSql = sql`(select max(ld_d.id) from bank_line_decisions ld_d where ld_d.line_id = ${bankLines.id})`;
