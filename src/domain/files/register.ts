// Регистрация модуля `files` при старте: ежедневная уборка фото без документа (§14).
import { registerJob } from '@/domain/platform/jobs';
import { deleteOrphanPhotos } from './photos';

export const ORPHAN_JOB = 'files.deleteOrphanPhotos';
const DAY_MS = 24 * 3600 * 1000;

export function register(): void {
  registerJob(ORPHAN_JOB, DAY_MS, deleteOrphanPhotos);
}
