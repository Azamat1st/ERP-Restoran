// Одно условие «мои задачи закупщика» (R24): источники задач, значок и доска берут его отсюда — копий нет.
import { sql, type SQL } from 'drizzle-orm';

/**
 * Открытая задача, свободная или назначенная мне, либо взятая мной: `status='open' AND (assigned_to IS NULL OR assigned_to = me)
 * OR status='in_progress' AND taken_by = me`. alias — имя таблицы `purchase_tasks` в запросе (по умолчанию само имя таблицы).
 */
export function purchaserTaskSql(userIdExpr: SQL, alias = 'purchase_tasks'): SQL {
  const t = sql.raw(`"${alias.replace(/"/g, '')}"`);
  return sql`((${t}.status = 'open' AND (${t}.assigned_to IS NULL OR ${t}.assigned_to = ${userIdExpr}))
    OR (${t}.status = 'in_progress' AND ${t}.taken_by = ${userIdExpr}))`;
}
