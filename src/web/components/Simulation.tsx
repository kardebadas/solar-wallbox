import { useState, type FormEvent } from 'react';
import type { Sample, Scenario, Settings, SimulateRequest, SimulateResult } from '../../shared/types.ts';
import { postSimulate } from '../api.ts';
import { formatTime } from '../format.ts';
import { useRequest } from '../hooks.ts';
import { Chart, type Series } from './Chart.tsx';
import {
  checkCurrents, clearCurrentsCheck, readSettings, SettingFields, type FieldName,
} from './fields.tsx';
import { Card, EnergyStats, Notice } from './ui.tsx';

const SCENARIOS: [Scenario, string][] = [
  ['sunny', 'Sunny day'], ['cloudy', 'Cloudy day'], ['variable', 'Passing clouds'], ['recorded', 'Recorded day'],
];
const OVERRIDES: FieldName[] = ['minCurrentA', 'maxCurrentA', 'batteryFloorSoc', 'importLimitW'];

const CHARTS: [title: string, unit: string, series: Series<Sample>[]][] = [
  ['Power', 'kW', [
    { label: 'Panels', color: 'solar', type: 'line', value: (s) => s.pvW / 1000 },
    { label: 'House', color: 'house', type: 'line', value: (s) => s.houseW / 1000 },
    { label: 'Car', color: 'car', type: 'line', value: (s) => s.carW / 1000 },
  ]],
  ['Current offered to the car', 'A', [
    { label: 'Current', color: 'car', type: 'step', value: (s) => s.offeredA },
  ]],
  ['House battery', '%', [
    { label: 'Charge', color: 'battery', type: 'area', value: (s) => s.batterySoc },
  ]],
];

function toRequest(data: FormData): SimulateRequest {
  const scenario = data.get('scenario') as Scenario;
  const soc = data.get('startSoc');
  return {
    scenario,
    date: scenario === 'recorded' ? String(data.get('date')) : undefined,
    startSoc: soc ? Number(soc) : undefined,
    settings: readSettings(data, OVERRIDES),
  };
}

function Form({ settings, busy, onRun }: {
  settings: Settings; busy: boolean; onRun: (request: SimulateRequest) => void;
}) {
  const [scenario, setScenario] = useState<Scenario>('variable');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!checkCurrents(event.currentTarget, settings)) return;
    onRun(toRequest(new FormData(event.currentTarget)));
  };
  return (
    <Card title="Simulate a day" className="narrow">
      <form onSubmit={submit} onInput={clearCurrentsCheck}>
        <label>
          Scenario
          <select name="scenario" value={scenario} onChange={(e) => setScenario(e.target.value as Scenario)}>
            {SCENARIOS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        </label>
        {scenario === 'recorded' && <label>Date<input type="date" name="date" required /></label>}
        <label>Battery at start (%)<input type="number" name="startSoc" min="0" max="100" placeholder="automatic" /></label>
        <details>
          <summary>Try other settings</summary>
          <p className="muted">Empty = the current value. Saved settings are not changed.</p>
          <SettingFields names={OVERRIDES} values={settings} optional />
        </details>
        <button type="submit" className="primary" disabled={busy}>{busy ? 'Simulating…' : 'Simulate'}</button>
      </form>
    </Card>
  );
}

function Results({ result: { series, totals } }: { result: SimulateResult }) {
  if (series.length === 0) return <Notice>No data for this day.</Notice>;
  return (
    <>
      <EnergyStats totals={totals} />
      {CHARTS.map(([title, unit, lines]) => (
        <Chart key={title} title={title} unit={unit} rows={series} x={(s) => formatTime(s.at)} series={lines} />
      ))}
    </>
  );
}

export function Simulation({ settings }: { settings: Settings }) {
  const [request, setRequest] = useState<SimulateRequest | null>(null);
  const { data, error, loading } = useRequest(
    () => (request ? postSimulate(request) : Promise.resolve(null)),
    request,
  );
  return (
    <>
      <Form settings={settings} busy={request !== null && loading} onRun={setRequest} />
      {error && <Notice tone="error">The simulation failed: {error}</Notice>}
      {data && <div className={loading ? 'dimmed' : ''}><Results result={data} /></div>}
    </>
  );
}
