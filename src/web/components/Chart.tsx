import type { ReactNode } from 'react';
import { Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatNumber, formatTick } from '../format.ts';
import { Card, Table } from './ui.tsx';

export type Color = 'solar' | 'car' | 'house' | 'grid' | 'battery';

export interface Series<Row> {
  label: string;
  color: Color;
  value: (row: Row) => number | null;   // null = no data: a gap, "—" in the table
  type?: 'bar' | 'line' | 'area' | 'step';
  stack?: string;
  faded?: boolean;           // second direction of the same entity (bars)
  dashed?: boolean;          // forecast or projection (lines)
}

interface Axis {
  domain?: [number, number];
  ticks?: string[];
  format?: (label: string) => string;
}

interface ChartProps<Row> {
  title: string;
  unit: string;
  rows: Row[];
  x: (row: Row) => string;
  series: Series<Row>[];
  axis?: Axis;
  note?: string;             // under the title
  children?: ReactNode;      // reference lines and areas
}

function mark<Row>({ label, color, value, type = 'bar', stack, faded, dashed }: Series<Row>) {
  const paint = `var(--${color})`;
  const common = { key: label, name: label, dataKey: value, isAnimationActive: false };
  if (type === 'bar') {
    return <Bar {...common} fill={paint} fillOpacity={faded ? 0.45 : 1} stackId={stack} maxBarSize={24} stroke="var(--surface)" strokeWidth={stack ? 1 : 0} />;
  }
  if (type === 'area') return <Area {...common} stroke={paint} fill={paint} fillOpacity={0.18} strokeWidth={2} />;
  return <Line {...common} type={type === 'step' ? 'stepAfter' : 'linear'} stroke={paint} strokeWidth={2} strokeDasharray={dashed ? '6 4' : undefined} dot={false} />;
}

const TICK = { fill: 'var(--muted)', fontSize: 12 };

function Plot<Row>({ unit, rows, x, series, axis, children }: Omit<ChartProps<Row>, 'title' | 'note'>) {
  return (
    <ResponsiveContainer width="100%" height={200}>
      <ComposedChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barGap={2}>
        <CartesianGrid vertical={false} stroke="var(--line)" />
        <XAxis dataKey={x} tickLine={false} stroke="var(--axis)" tick={TICK} minTickGap={16} ticks={axis?.ticks} tickFormatter={axis?.format} />
        <YAxis width={40} tickLine={false} axisLine={false} tick={TICK} tickFormatter={formatTick} domain={axis?.domain} />
        <Tooltip
          formatter={(value) => `${formatNumber(Number(value))} ${unit}`}
          contentStyle={{ background: 'var(--surface)', border: '1px solid var(--axis)', borderRadius: 8 }}
          itemStyle={{ color: 'var(--ink)' }}
          labelStyle={{ color: 'var(--muted)' }}
          cursor={{ fill: 'var(--line)', stroke: 'var(--axis)', fillOpacity: 0.5 }}
        />
        {series.map(mark)}
        {children}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function Legend<Row>({ series }: { series: Series<Row>[] }) {
  return (
    <ul className="legend">
      {series.map((s) => (
        <li key={s.label}>
          <i className={s.dashed ? 'dashed' : undefined} style={{ color: `var(--${s.color})`, opacity: s.faded ? 0.45 : 1 }} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

const cell = (value: number | null) => (value === null ? '—' : formatNumber(value));

/** One chart card: legend for two or more series, plot, and the same data as a table. */
export function Chart<Row>({ title, note, ...plot }: ChartProps<Row>) {
  const { rows, x, series, unit } = plot;
  return (
    <Card title={`${title} (${unit})`}>
      {note && <p className="muted">{note}</p>}
      {series.length > 1 && <Legend series={series} />}
      <Plot {...plot} />
      <details>
        <summary>Show as table</summary>
        <Table
          head={['When', ...series.map((s) => s.label)]}
          rows={rows.map((row) => [x(row), ...series.map((s) => cell(s.value(row)))])}
        />
      </details>
    </Card>
  );
}
