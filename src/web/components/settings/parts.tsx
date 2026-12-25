import type { ReactNode } from 'react';
import { useRequest } from '../../hooks.ts';
import { Notice } from '../ui.tsx';

/** The Save button of a page, and what came of it. */
export function SaveBar({ pending, saved, error, children }: {
  pending?: boolean; saved?: boolean; error?: string; children?: ReactNode;
}) {
  return (
    <>
      <div className="actions">
        <button type="submit" className="primary" disabled={pending}>{pending ? 'Saving…' : 'Save'}</button>
        {children}
      </div>
      {saved && <Notice>Saved.</Notice>}
      {error && <Notice tone="error">Could not save: {error}</Notice>}
    </>
  );
}

/** A form waits for the stored values: empty inputs could be saved over them. */
export function Loaded<T>({ load, children }: { load: () => Promise<T>; children: (data: T) => ReactNode }) {
  const { data, error } = useRequest(load, load);
  if (error) return <Notice tone="error">Could not read these settings: {error}</Notice>;
  if (data === undefined) return <Notice>Loading…</Notice>;
  return children(data);
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label>
      {label}
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Check({ label, checked, onChange }: {
  label: string; checked: boolean; onChange: (checked: boolean) => void;
}) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}
