import { useState } from 'react';
import type { Settings } from '../../shared/types.ts';
import { formatClock, gridWindow } from '../format.ts';
import { SettingFields } from './fields.tsx';

/** Offered when the window is first switched on. */
const SUGGESTED = ['10:00', '18:00'];

/** After a save, the inputs show what the server stored. */
export function showGridWindow(form: HTMLFormElement, settings: Settings): void {
  if (!gridWindow(settings)) return;
  (form.elements.namedItem('gridFrom') as HTMLInputElement).value = formatClock(settings.gridWindowStartMin);
  (form.elements.namedItem('gridTo') as HTMLInputElement).value = formatClock(settings.gridWindowEndMin);
}

function TimeField({ name, label, value, onChange }: {
  name: string; label: string; value: string; onChange: (value: string) => void;
}) {
  return (
    <label>
      {label}
      <input type="time" name={name} required value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function timesNote(from: string, to: string): string {
  if (from === to) return 'The same start and end means no window.';
  if (from > to) return `Runs past midnight, to ${to} the next day.`;
  return 'A window can also run past midnight, for example 22:00 to 06:00.';
}

export function GridWindow({ settings }: { settings: Settings }) {
  const stored = gridWindow(settings) !== null;
  const [on, setOn] = useState(stored);
  const [from, setFrom] = useState(stored ? formatClock(settings.gridWindowStartMin) : SUGGESTED[0]);
  const [to, setTo] = useState(stored ? formatClock(settings.gridWindowEndMin) : SUGGESTED[1]);
  return (
    <fieldset>
      <legend>Grid charging window</legend>
      <label className="switch">
        <input type="checkbox" role="switch" name="gridOn" checked={on} onChange={(event) => setOn(event.target.checked)} />
        Guarantee charging at set hours (Smart mode)
      </label>
      <small className="muted">Outside these hours, or when off, Smart mode follows the sun as usual.</small>
      <fieldset className="inner" disabled={!on} hidden={!on}>
        <div className="pair">
          <TimeField name="gridFrom" label="From" value={from} onChange={setFrom} />
          <TimeField name="gridTo" label="To" value={to} onChange={setTo} />
        </div>
        <small className="muted">{timesNote(from, to)}</small>
        <SettingFields names={['gridWindowA']} values={settings} />
      </fieldset>
    </fieldset>
  );
}
