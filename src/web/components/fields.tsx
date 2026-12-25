import { useState } from 'react';
import { SETTING_RANGES, type NumericSetting } from '../../shared/limits.ts';
import type { Settings } from '../../shared/types.ts';
import { compass } from '../format.ts';

/** The settings typed as plain numbers; the grid window times have their own inputs. */
export type FieldName = Exclude<NumericSetting, 'gridWindowStartMin' | 'gridWindowEndMin'>;

interface Field { label: string; step: number | 'any'; hint?: string; options?: number[]; }   // options: a list to pick from

export const FIELDS: Record<FieldName, Field> = {
  pvPeakKw: { label: 'Panel peak power (kWp)', step: 'any', hint: 'All panels together, from the invoice or data sheet. 0 = not set.' },
  panelTiltDeg: { label: 'Panel tilt (degrees)', step: 1, hint: '0 is flat, 90 is vertical. Most pitched roofs are 20 to 40.' },
  panelAzimuthDeg: { label: 'Panel direction (degrees)', step: 1, hint: '0 = south, -90 = east, 90 = west.' },
  systemEfficiencyPct: { label: 'System efficiency (%)', step: 1, hint: 'Losses in wiring, heat and inverter. 80 is typical.' },
  inverterMaxKw: { label: 'Inverter maximum (kW)', step: 'any', hint: 'The most the inverter can deliver. 0 = no limit.' },
  batteryKwh: { label: 'Battery capacity (kWh)', step: 'any', hint: 'Usable capacity of all batteries together. 0 = not set.' },
  batteryFloorSoc: { label: 'Minimum battery level (%)', step: 1, hint: 'The car stops below it, and estimates treat it as empty. 0 = none.' },
  minCurrentA: { label: 'Minimum current (A)', step: 1, hint: 'What Smart mode gives the car in its surplus hours, sun or not.' },
  maxCurrentA: { label: 'Maximum current (A)', step: 1, hint: 'What your circuit and charger can take.' },
  gridWindowA: { label: 'Guaranteed current (A)', step: 1, hint: 'The car gets at least this inside the window, and more if the sun gives it.' },
  voltageV: { label: 'Grid voltage (V)', step: 1, hint: 'Of your house supply: 230 in most of Europe.' },
  importLimitW: { label: 'Grid import limit (W)', step: 1, hint: 'Charging slows or stops to stay under it.' },
  surplusLookbackDays: { label: 'Days Smart mode learns from', step: 1, options: [1, 3, 7], hint: 'It charges in the hours that had solar surplus on these days.' },
  latitude: { label: 'Latitude', step: 'any', hint: 'For the weather and solar forecast.' },
  longitude: { label: 'Longitude', step: 'any' },
};

/** A choice among the usual values, plus the stored one when it is not among them. */
function Pick({ name, value, options }: { name: FieldName; value: number; options: number[] }) {
  const all = [...new Set([...options, value])].sort((a, b) => a - b);
  return (
    <select name={name} defaultValue={value}>
      {all.map((option) => <option key={option} value={option}>{option === 1 ? '1 day' : `${option} days`}</option>)}
    </select>
  );
}

/** An input with its hint; the panel direction is also said in words as it is typed. */
function SettingField({ name, value, optional }: { name: FieldName; value: number; optional?: boolean }) {
  const { label, step, hint, options } = FIELDS[name];
  const { minimum, maximum } = SETTING_RANGES[name];
  const [typed, setTyped] = useState(value);
  if (options) {
    return (
      <label>
        {label}
        <Pick name={name} value={value} options={options} />
        {hint && <small>{hint}</small>}
      </label>
    );
  }
  return (
    <label>
      {label}
      <input
        type="number"
        name={name}
        min={minimum}
        max={maximum}
        step={step}
        required={!optional}
        defaultValue={optional ? undefined : value}
        placeholder={optional ? String(value) : undefined}
        onChange={(event) => setTyped(Number(event.target.value))}
      />
      {hint && <small>{hint}</small>}
      {name === 'panelAzimuthDeg' && Math.abs(typed) <= maximum && <small><b>Facing {compass(typed)}.</b></small>}
    </label>
  );
}

export function SettingFields({ names, values, optional }: {
  names: FieldName[]; values: Settings; optional?: boolean;
}) {
  return names.map((name) => <SettingField key={name} name={name} value={values[name]} optional={optional} />);
}

/** Only the filled-in fields, as numbers. */
export function readSettings(data: FormData, names: FieldName[]): Partial<Settings> {
  const filled = names.filter((name) => data.get(name));
  return Object.fromEntries(filled.map((name) => [name, Number(data.get(name))]));
}

const maxInput = (form: HTMLFormElement) => form.elements.namedItem('maxCurrentA') as HTMLInputElement | null;

/** Min must not exceed max; a field left empty counts as its current value. Shows the problem. */
export function checkCurrents(form: HTMLFormElement, current: Settings): boolean {
  const next = { ...current, ...readSettings(new FormData(form), ['minCurrentA', 'maxCurrentA']) };
  if (next.minCurrentA <= next.maxCurrentA) return true;
  const input = maxInput(form)!;   // only a form with these fields can get them wrong
  input.closest('details')?.setAttribute('open', '');
  input.setCustomValidity('The maximum current cannot be lower than the minimum.');
  input.reportValidity();
  return false;
}

/** For the form's onInput: any edit re-arms the check above. */
export const clearCurrentsCheck = (event: { currentTarget: HTMLFormElement }) =>
  maxInput(event.currentTarget)?.setCustomValidity('');
