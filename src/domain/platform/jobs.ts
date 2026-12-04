import { clock } from './clock';
import { logger } from './logger';
import type { SysCtx } from './types';

type Job = { name: string; everyMs: number; run: (sys: SysCtx) => Promise<unknown> | unknown };

const jobs = new Map<string, Job>();
let started = false;

/** Фоновая проверка модуля; регистрируется в его register(). Запускает её только сервер (instrumentation), в тестах — нет. */
export function registerJob(name: string, everyMs: number, run: (sys: SysCtx) => Promise<unknown> | unknown): void {
  if (jobs.has(name)) throw new Error(`Фоновая проверка «${name}» уже зарегистрирована`);
  if (!(everyMs > 0)) throw new Error(`Фоновая проверка «${name}»: период должен быть больше нуля`);
  jobs.set(name, { name, everyMs, run });
}

/** Запускает все зарегистрированные проверки по таймеру; один прогон проверки не накладывается на другой. */
export function startJobs(): void {
  if (started || process.env.VITEST) return;
  started = true;
  for (const job of jobs.values()) {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        await job.run({ now: clock.now() });
      } catch (error) {
        logger.error('job.failed', { job: job.name, error });
      } finally {
        running = false;
      }
    };
    setInterval(tick, job.everyMs).unref();
  }
}
