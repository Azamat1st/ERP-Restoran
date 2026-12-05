import { createUser } from '../../src/domain/identity';
import type { Ctx, Role } from '../../src/domain/platform/types';
import { must } from './ui';

/** Логины новых ролей второго круга для e2e: создаются доменной командой от имени учредителя (пароль — общий пароль спека). */
export const MONEY_ROLE_LOGINS = {
  chief: { login: 'chief', role: 'chief_accountant', fullName: 'Главный бухгалтер' },
  ipacc: { login: 'ipacc', role: 'ip_accountant', fullName: 'Бухгалтер по ИП' },
  cashman: { login: 'cashman', role: 'cash_manager', fullName: 'Менеджер кассы' },
} as const satisfies Record<string, { login: string; role: Role; fullName: string }>;

export async function createMoneyRoleUsers(admin: Ctx, password: string): Promise<Record<keyof typeof MONEY_ROLE_LOGINS, string>> {
  const ids = {} as Record<keyof typeof MONEY_ROLE_LOGINS, string>;
  for (const [key, def] of Object.entries(MONEY_ROLE_LOGINS) as [keyof typeof MONEY_ROLE_LOGINS, (typeof MONEY_ROLE_LOGINS)[keyof typeof MONEY_ROLE_LOGINS]][]) {
    ids[key] = must(await createUser(admin, { idempotencyKey: `e2e-${def.login}`, fullName: def.fullName, login: def.login, role: def.role,
      locationId: null, locale: 'ru', tempPassword: password })).userId;
  }
  return ids;
}
