'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { chooseWorkspace } from '@/ui/identity/actions';
import { ListCard } from '@/ui/kit/ListCard';

type Props = {
  /** Что выбирает `chooseWorkspace`: id точки. */
  value: string;
  title: string;
  meta: string;
  /** Главное число плитки, уже отформатированное; склад и цех — счётчик, без денег. */
  figure: string;
  tag?: React.ReactNode;
};

/** Плитка точки на «Карте проектов»: нажатие работает как переключатель места (`chooseWorkspace`) и ведёт на главную точки. */
export function ProjectTile({ value, title, meta, figure, tag }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const open = () => start(async () => {
    const result = await chooseWorkspace(value);
    if (result.ok) router.push(result.data.redirectTo);
  });
  return (
    <button type="button" onClick={open} disabled={pending} data-testid={`project-${value}`} className="block w-full text-left disabled:opacity-60">
      <ListCard title={title} meta={meta} value={figure} tag={tag} />
    </button>
  );
}
