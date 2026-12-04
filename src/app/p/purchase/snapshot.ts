// Снимок формы закупки (история 36, §15): черновик с фото и «данные формы» элемента очереди для «Открыть и исправить».
import type { Product, Supplier } from '@/domain/catalog/types';
import type { Id } from '@/domain/platform/types';
import { draftKey } from '@/ui/kit/drafts';
import type { Slot } from './FormParts';
import type { Header, Kind, Line } from './model';

export type FormSnapshot = { idempotencyKey: string; kind: Kind; header: Header; lines: Line[]; slots: Slot[];
  added: { products: Product[]; suppliers: Supplier[] } };   // заведённые прямо из формы — их нет в справочных данных
/** Что даёт форме офлайн-обёртка: кто сохраняет, где черновик, с чего начать и куда класть снимок.
 * firstSavedAt — момент первого «Сохранить» у элемента очереди («Открыть и исправить»): закупка была тогда. */
export type OfflineHooks = { userId: Id; draftKey: string; seed: FormSnapshot | null; firstSavedAt: string | null; onSnapshot: (s: FormSnapshot) => void };

/** Черновик «маршрут + документ» (§13) — свой у каждого вида и пользователя устройства. */
export const purchaseDraftKey = (kind: Kind, userId: Id) => `${draftKey(`/p/purchase?kind=${kind}`)}@${userId}`;
