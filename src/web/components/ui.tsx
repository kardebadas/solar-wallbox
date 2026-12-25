import type { ReactNode } from 'react';
import { clamp } from '../../shared/energy.ts';
import type { SimulateResult } from '../../shared/types.ts';
import { formatEnergy, formatPct } from '../format.ts';
import { solarShare } from '../summary.ts';
import type { Color } from './Chart.tsx';

export function Card({ title, children, className = '' }: {
  title: string; children: ReactNode; className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export function Notice({ tone = 'info', children }: {
  tone?: 'info' | 'warning' | 'error'; children: ReactNode;
}) {
  return (
    <p className={`notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {tone !== 'info' && <span aria-hidden="true">⚠ </span>}
      {children}
    </p>
  );
}

/** A stroked 24 x 24 symbol, decoration only: its name is always written beside it. */
export function Icon({ path }: { path: string }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>;
}

export function Stats({ items }: { items: [label: string, value: string][] }) {
  return (
    <dl className="stats">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A horizontal fill, with an optional marker (both 0 to 100). */
export function Meter({ label, pct, color, mark = 0 }: { label: string; pct: number; color: Color; mark?: number }) {
  const value = Math.round(clamp(pct, 0, 100));
  return (
    <div className="meter" role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <b style={{ width: `${value}%`, background: `var(--${color})` }} />
      {mark > 0 && <i style={{ left: `${mark}%` }} />}
    </div>
  );
}

export function EnergyStats({ totals }: { totals: SimulateResult['totals'] }) {
  return (
    <Stats
      items={[
        ['Produced', formatEnergy(totals.pvKwh)],
        ['Into the car', formatEnergy(totals.carKwh)],
        ['From solar', formatPct(solarShare(totals.carSolarKwh, totals.carKwh))],
        ['From the grid', formatEnergy(totals.importKwh)],
      ]}
    />
  );
}

export function Choices<T extends string | number>({ label, options, value, disabled, onPick }: {
  label: string; options: [T, string][]; value: T; disabled?: boolean; onPick: (value: T) => void;
}) {
  return (
    <div className="choices" role="group" aria-label={label}>
      {options.map(([option, text]) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          disabled={disabled}
          onClick={() => onPick(option)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="scroll" tabIndex={0}>
      <table>
        <thead>
          <tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
