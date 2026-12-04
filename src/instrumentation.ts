// Старт сервера: проверка env (без обязательного ключа сервер не стартует), регистрация модулей, фоновые проверки.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { assertConfig } = await import('./domain/platform/config');
  assertConfig();
  const { initDomain } = await import('./domain/init');
  initDomain();
  const { startJobs } = await import('./domain/platform/jobs');
  startJobs();
}
