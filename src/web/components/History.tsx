import { useState } from 'react';
import type { HistoryBucket, Session } from '../../shared/types.ts';
import { getHistory, getSessions } from '../api.ts';
import {
  formatDateTime, formatDay, formatDuration, formatEnergy, formatMonth, formatPct, formatTime,
} from '../format.ts';
import { useRequest } from '../hooks.ts';
import { byMonth, sumBuckets } from '../summary.ts';
import { Chart, type Series } from './Chart.tsx';
import { Card, Choices, EnergyStats, Notice, Table } from './ui.tsx';

const RANGES: [number, string][] = [
  [1, '1 day'], [7, '7 days'], [30, '30 days'], [70, '70 days'], [365, '1 year'],
];

type Bucket = Series<HistoryBucket>;

const CHARTS: [title: string, series: Bucket[]][] = [
  ['Panels and house', [
    { label: 'Panels', color: 'solar', value: (b) => b.pvKwh },
    { label: 'House', color: 'house', value: (b) => b.houseKwh },
  ]],
  ['Car', [
    { label: 'From solar', color: 'solar', stack: 'car', value: (b) => b.carSolarKwh },
    { label: 'From battery or grid', color: 'car', stack: 'car', value: (b) => Math.max(0, b.carKwh - b.carSolarKwh) },
  ]],
  ['Grid', [
    { label: 'Imported', color: 'grid', value: (b) => b.importKwh },
    { label: 'Exported', color: 'grid', faded: true, value: (b) => b.exportKwh },
  ]],
  ['Battery', [
    { label: 'Charged', color: 'battery', value: (b) => b.chargeKwh },
    { label: 'Discharged', color: 'battery', faded: true, value: (b) => b.dischargeKwh },
  ]],
];

function Energy({ buckets, days }: { buckets: HistoryBucket[]; days: number }) {
  const monthly = days > 90;
  const rows = monthly ? byMonth(buckets) : buckets;
  const format = monthly ? formatMonth : days <= 2 ? formatTime : formatDay;
  return (
    <>
      <EnergyStats totals={sumBuckets(buckets)} />
      <div className="grid">
        {CHARTS.map(([title, series]) => (
          <Chart key={title} title={title} unit="kWh" rows={rows} x={(b) => format(b.start)} series={series} />
        ))}
      </div>
    </>
  );
}

function Sessions({ sessions }: { sessions: Session[] }) {
  return (
    <Card title="Charging sessions">
      {sessions.length === 0 ? <p className="muted">No sessions in this period.</p> : (
        <Table
          head={['Start', 'Duration', 'Energy', 'From solar']}
          rows={sessions.map((s) => [
            formatDateTime(s.start),
            s.end === null ? 'Ongoing' : formatDuration(s.end - s.start),
            formatEnergy(s.kwh),
            formatPct(s.solarPct),
          ])}
        />
      )}
    </Card>
  );
}

export function History() {
  const [days, setDays] = useState(7);
  const { data, error, loading } = useRequest(
    async () => {
      const [buckets, sessions] = await Promise.all([getHistory(days), getSessions(days)]);
      return { days, buckets, sessions };
    },
    days,
  );
  return (
    <>
      <Choices label="Period" options={RANGES} value={days} onPick={setDays} />
      {error && <Notice tone="error">Could not read the history: {error}</Notice>}
      {loading && <Notice>Loading the history…</Notice>}
      {data && (
        <div className={loading ? 'dimmed' : ''}>
          {data.buckets.length === 0
            ? <Notice>No records in this period yet. They appear here as the system runs.</Notice>
            : <Energy buckets={data.buckets} days={data.days} />}
          <Sessions sessions={data.sessions} />
        </div>
      )}
    </>
  );
}
