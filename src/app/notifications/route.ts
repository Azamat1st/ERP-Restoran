import { NextResponse } from 'next/server';
import { config } from '@/domain/platform/config';

/** Старый адрес «Уведомлений» (U-43): закладки живут, ведут на «Задачи». */
export function GET(): NextResponse {
  return NextResponse.redirect(new URL('/tasks', config.appUrl), 307);
}
