'use client';

import { actAsAction } from '@/ui/identity/actions';
import { FormStatus } from '@/ui/kit/FormStatus';
import { type SubmitState, useSubmit } from '@/ui/kit/submit';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';

function Choice({ id, label }: { id: string; label: string }) {
  const { state, submit, retry } = useSubmit(() => actAsAction(id), { onDone: (data) => window.location.assign(data.redirectTo) });
  return (
    <li>
      <Status state={state} onRetry={retry} />
      <button type="button" className={`${SECONDARY_BUTTON} w-full`} disabled={state.kind === 'sending'} onClick={() => void submit()}>{label}</button>
    </li>
  );
}
const Status = ({ state, onRetry }: { state: SubmitState<unknown>; onRetry: () => void }) => <FormStatus state={state} onRetry={onRetry} />;

export function ActAsList({ options }: { options: { id: string; label: string }[] }) {
  return <ul className="space-y-2">{options.map((o) => <Choice key={o.id} id={o.id} label={o.label} />)}</ul>;
}
