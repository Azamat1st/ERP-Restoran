'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { chooseWorkspace } from '@/ui/identity/actions';
import { Switcher } from '@/ui/kit/Switcher';
import { useViewer } from '@/ui/kit/viewer';

/** Переключатель места: учредителю — лист мест, сотруднику — подпись без стрелки. Выбор ставит cookie и ведёт на главную места. */
export function WorkspaceSwitcher() {
  const viewer = useViewer();
  const router = useRouter();
  const [, start] = useTransition();
  if (!viewer) return null;
  const { workspace, places } = viewer;
  const choose = (value: string) =>
    start(async () => {
      const result = await chooseWorkspace(value);
      if (result.ok) router.push(result.data.redirectTo);
    });
  return (
    <Switcher
      place={workspace.label}
      detail={workspace.detail ?? undefined}
      activeId={workspace.value}
      places={places.map((p) => ({ id: p.value, label: p.label, detail: p.detail ?? undefined, onSelect: () => choose(p.value) }))}
    />
  );
}
