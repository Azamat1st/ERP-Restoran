'use client';

import { SECONDARY_BUTTON } from '@/ui/kit/tone';

export function PrintButton({ label }: { label: string }) {
  return <button type="button" className={SECONDARY_BUTTON} onClick={() => window.print()}>{label}</button>;
}
