import { z } from 'zod';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type Config = {
  databaseUrl: string;
  uploadDir: string;
  appUrl: string;
  cookieSecure: boolean;
  logLevel: LogLevel;
};

const DEFAULT_UPLOAD_DIR = '.data/uploads';

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_URL: z.url(),
  UPLOAD_DIR: z.string().min(1).optional(),
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  LOG_LEVEL: z.enum(LOG_LEVELS).optional(),
});

export class ConfigError extends Error {
  constructor(readonly keys: string[]) {
    super(`Конфигурация неверна: не задан или неверен ключ окружения ${keys.join(', ')} (см. .env.example)`);
    this.name = 'ConfigError';
  }
}

/** Разбирает env (§2). Бросает ConfigError с именами неверных или отсутствующих ключей. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError([...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))]);
  }
  const values = parsed.data;
  return {
    databaseUrl: values.DATABASE_URL,
    appUrl: values.APP_URL.replace(/\/+$/, ''),
    uploadDir: values.UPLOAD_DIR ?? DEFAULT_UPLOAD_DIR, // относительный путь — от корня проекта (cwd)
    cookieSecure: values.COOKIE_SECURE === 'true',
    logLevel: values.LOG_LEVEL ?? 'info',
  };
}

let cached: Config | null = null;

function current(): Config {
  cached ??= loadConfig(process.env);
  return cached;
}

/** Проверяет env при старте сервера (instrumentation): без обязательного ключа сервер не стартует. */
export function assertConfig(): Config {
  return current();
}

/** Конфиг процесса; разбирается при первом обращении. */
export const config: Config = {
  get databaseUrl() {
    return current().databaseUrl;
  },
  get uploadDir() {
    return current().uploadDir;
  },
  get appUrl() {
    return current().appUrl;
  },
  get cookieSecure() {
    return current().cookieSecure;
  },
  get logLevel() {
    return current().logLevel;
  },
};
