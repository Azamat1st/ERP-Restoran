import { z } from 'zod';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type Config = {
  databaseUrl: string;
  uploadDir: string;
  appUrl: string;
  cookieSecure: boolean;
  logLevel: LogLevel;
  /** Ключ HMAC для хэшей карты и паспорта сотрудников; в production обязателен. */
  payrollHashKey: string;
  /** Ключ AES-256-GCM кадровых файлов на диске (32 байта); в production обязателен (решение 9.1). */
  hrFilesKey: Buffer;
};

const DEFAULT_UPLOAD_DIR = '.data/uploads';

/** Ключ кадровых файлов — 32 байта в base64 (`openssl rand -base64 32`). */
const HR_FILES_KEY_BYTES = 32;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const hrFilesKeySchema = z.string().regex(BASE64).refine((v) => Buffer.from(v, 'base64').length === HR_FILES_KEY_BYTES);

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_URL: z.url(),
  UPLOAD_DIR: z.string().min(1).optional(),
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  LOG_LEVEL: z.enum(LOG_LEVELS).optional(),
  PAYROLL_HASH_KEY: z.string().min(16).optional(),
  HR_FILES_KEY: z.string().refine((v) => v === '' || hrFilesKeySchema.safeParse(v).success).optional(), // пусто — как не задан
  NODE_ENV: z.string().optional(),
});

/** Ключ вне production: хэши в разработке и тестах стабильны, но им нельзя защищать боевые данные. */
const DEV_PAYROLL_HASH_KEY = 'dev-only-payroll-hash-key-not-secret';
/** Ключ кадровых файлов вне production (32 байта): файлы разработки читаются, но боевые им не защитить. */
const DEV_HR_FILES_KEY = 'dev-only-hr-files-key-not-secret';

export class ConfigError extends Error {
  constructor(readonly keys: string[]) {
    super(`Конфигурация неверна: не задан или неверен ключ окружения ${keys.join(', ')} (см. .env.example)`);
    this.name = 'ConfigError';
  }
}

/**
 * Ключ кадровых файлов, явно заданный в окружении (32 байта); не задан или пуст — `null`: встроенный ключ разработки сюда не подставляется
 * (им нельзя шифровать боевые файлы — `files:encrypt-hr`). Задан неверно — ConfigError(['HR_FILES_KEY']). Значение ключа нигде не печатается.
 */
export function explicitHrFilesKey(env: Record<string, string | undefined>): Buffer | null {
  const raw = env.HR_FILES_KEY;
  if (raw === undefined || raw === '') return null;
  if (!hrFilesKeySchema.safeParse(raw).success) throw new ConfigError(['HR_FILES_KEY']);
  return Buffer.from(raw, 'base64');
}

/** Разбирает env (§2). Бросает ConfigError с именами неверных или отсутствующих ключей. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError([...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))]);
  }
  const values = parsed.data;
  if (values.NODE_ENV === 'production' && !values.PAYROLL_HASH_KEY) throw new ConfigError(['PAYROLL_HASH_KEY']);
  const hrFilesKey = explicitHrFilesKey(values);
  if (values.NODE_ENV === 'production' && !hrFilesKey) throw new ConfigError(['HR_FILES_KEY']);
  return {
    databaseUrl: values.DATABASE_URL,
    appUrl: values.APP_URL.replace(/\/+$/, ''),
    uploadDir: values.UPLOAD_DIR ?? DEFAULT_UPLOAD_DIR, // относительный путь — от корня проекта (cwd)
    cookieSecure: values.COOKIE_SECURE === 'true',
    logLevel: values.LOG_LEVEL ?? 'info',
    payrollHashKey: values.PAYROLL_HASH_KEY ?? DEV_PAYROLL_HASH_KEY,
    hrFilesKey: hrFilesKey ?? Buffer.from(DEV_HR_FILES_KEY),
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
  get payrollHashKey() {
    return current().payrollHashKey;
  },
  get hrFilesKey() {
    return current().hrFilesKey;
  },
};
