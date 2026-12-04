import { clock } from './clock';
import { config, type LogLevel } from './config';

type LogData = object;

const LEVEL_RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
/** Секретное слово в любом месте имени ключа, без учёта регистра (§5): pinCode, pin_code, tempPassword, apiToken … */
const SECRET_KEY = /passw|pin|token|secret|cookie|authori[sz]ation|hash|^sid$/i;
const REDACTED = '[скрыто]';
const MAX_DEPTH = 6;

function sanitize(value: unknown, depth: number): unknown {
  if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack };
  if (depth >= MAX_DEPTH) return '[…]';
  if (Array.isArray(value)) return value.map((item) => sanitize(item, depth + 1));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, SECRET_KEY.test(key) ? REDACTED : sanitize(item, depth + 1)]),
    );
  }
  return value;
}

function minRank(): number {
  try {
    return LEVEL_RANK[config.logLevel];
  } catch {
    // Лог не должен падать из-за конфига: неверный env и так остановит сервер при старте.
    return LEVEL_RANK.info;
  }
}

function write(level: 'info' | 'warn' | 'error', event: string, data?: LogData): void {
  if (LEVEL_RANK[level] < minRank()) return;
  const payload = data ? (sanitize(data, 0) as Record<string, unknown>) : {};
  const line = JSON.stringify({ at: clock.now().toISOString(), level, event, ...payload });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/** Структурный лог в stdout, одна JSON-строка на событие; секреты вырезаются по имени ключа. */
export const logger = {
  info: (event: string, data?: LogData) => write('info', event, data),
  warn: (event: string, data?: LogData) => write('warn', event, data),
  error: (event: string, data?: LogData) => write('error', event, data),
};
