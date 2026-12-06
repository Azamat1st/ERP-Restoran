// «Автор закупки или учредитель» — одно правило для отмены закупки до приёмки, переноса срока и кнопки «Перенести срок».
import type { Actor, Id } from '@/domain/platform/types';

export const isAuthorOrFounder = (actor: Actor, authorUserId: Id): boolean => authorUserId === actor.userId || actor.role === 'admin';
