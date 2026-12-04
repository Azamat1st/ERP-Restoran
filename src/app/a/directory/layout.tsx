import type { ReactNode } from 'react';
import { DirectoryShell } from './DirectoryShell';

export default function DirectoryLayout({ children }: { children: ReactNode }) {
  return <DirectoryShell>{children}</DirectoryShell>;
}
