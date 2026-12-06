'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import type { ActionResponse } from '@/ui/kit/submit';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';

export type FormValues = Record<string, string | boolean>;
export type FormField = {
  name: string; labelKey: string; labelValues?: Record<string, string | number>;
  kind: 'text' | 'password' | 'select' | 'checkbox' | 'decimal' | 'date';
  options?: { value: string; label: string }[];
  /** Ключ ошибки команды, если он не совпадает с именем поля (packUnits.0.factor …). */
  errorKey?: string;
  /** Пояснение под полем (ключ перевода): зачем порог и что он меняет. */
  hintKey?: string;
  /** Поле видно, только пока другое поле формы равно значению (вид цеха — у типа «Цех»); скрытое значение решает action. */
  visibleWhen?: { field: string; value: string };
};
type Props = {
  fields: FormField[]; initial?: FormValues; submitLabelKey: string;
  action: (values: FormValues, idempotencyKey: string) => Promise<ActionResponse<unknown>>;
};

/** Форма справочника: поля, ошибки под полями, «Проверьте выделенные поля»; после успеха — новая форма и обновление списка. */
export function EntityForm(props: Props) {
  const [generation, setGeneration] = useState(0);
  return <FormBody key={generation} {...props} onSaved={() => setGeneration((g) => g + 1)} />;
}

function FormBody({ fields, initial = {}, submitLabelKey, action, onSaved }: Props & { onSaved: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const [values, setValues] = useState<FormValues>(() => Object.fromEntries(fields.map((f) => [f.name, initial[f.name] ?? (f.kind === 'checkbox' ? false : (f.options?.[0]?.value ?? ''))])));
  const { state, submit, retry, fieldError } = useSubmit((key) => action(values, key), {
    onDone: () => { router.refresh(); onSaved(); },
  });
  const set = (name: string, value: string | boolean) => setValues((v) => ({ ...v, [name]: value }));

  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <FormStatus state={state} onRetry={retry} />
      {fields.filter((f) => !f.visibleWhen || values[f.visibleWhen.field] === f.visibleWhen.value).map((f) => {
        const id = `f-${f.name}`;
        const error = fieldError(f.errorKey ?? f.name);
        const label = t(f.labelKey, f.labelValues);
        if (f.kind === 'checkbox') {
          return (
            <label key={f.name} className="flex min-h-tap items-center gap-3 text-body text-ink">
              <input type="checkbox" className="size-6" checked={values[f.name] === true} onChange={(e) => set(f.name, e.target.checked)} />
              {label}
              <FieldError messageKey={error} />
            </label>
          );
        }
        return (
          <div key={f.name}>
            <label htmlFor={id} className="mb-1 block text-body font-semibold text-ink">{label}</label>
            {f.kind === 'select' ? (
              <select id={id} className={INPUT} aria-invalid={Boolean(error)} value={String(values[f.name])} onChange={(e) => set(f.name, e.target.value)}>
                {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : (
              <input id={id} className={INPUT} aria-invalid={Boolean(error)} type={f.kind === 'password' ? 'password' : f.kind === 'date' ? 'date' : 'text'}
                inputMode={f.kind === 'decimal' ? 'decimal' : undefined} autoComplete={f.kind === 'password' ? 'new-password' : 'off'}
                value={String(values[f.name])} onChange={(e) => set(f.name, e.target.value)} />
            )}
            {f.hintKey && <p className="mt-1 text-small text-ink-muted">{t(f.hintKey)}</p>}
            <FieldError messageKey={error} />
          </div>
        );
      })}
      <button type="submit" disabled={state.kind === 'sending'} className={PRIMARY_BUTTON}>{t(submitLabelKey)}</button>
    </form>
  );
}

/** Кнопка одного действия (включить, отключить): ошибка домена — рядом, успех — обновление списка. */
export function ActionButton({ labelKey, action }: { labelKey: string; action: () => Promise<ActionResponse<unknown>> }) {
  const t = useTranslations();
  const router = useRouter();
  const { state, submit, retry } = useSubmit(() => action(), { onDone: () => router.refresh() });
  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" onClick={() => void submit()} disabled={state.kind === 'sending'} className={SECONDARY_BUTTON}>{t(labelKey)}</button>
      {state.kind === 'invalid'
        ? <p role="alert" className="text-small text-red-text">{t(state.error.messageKey, state.error.meta as Record<string, string | number> | undefined)}</p>
        : state.kind !== 'done' && <FormStatus state={state} onRetry={retry} />}
    </span>
  );
}
