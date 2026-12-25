import { ReferenceLine } from 'recharts';
import type { Outlook } from '../../shared/outlook.ts';
import type { Settings } from '../../shared/types.ts';
import { formatPct } from '../format.ts';
import { useOutlook } from '../hooks.ts';
import { outlookRows, type OutlookRow } from '../summary.ts';
import { Chart, type Series } from './Chart.tsx';
import { energyOrDash, powerOrDash, SetupPrompt } from './OutlookCards.tsx';
import { SolarByDay } from './SolarByDay.tsx';
import { Notice, Stats } from './ui.tsx';

const SOLAR: Series<OutlookRow>[] = [
  { label: 'Produced', color: 'solar', type: 'area', value: (r) => r.actualPvKw },
  { label: 'Forecast', color: 'solar', type: 'line', dashed: true, value: (r) => r.forecastPvKw },
];
const BATTERY: Series<OutlookRow>[] = [
  { label: 'Recorded', color: 'battery', type: 'area', value: (r) => r.soc },
  { label: 'Projected', color: 'battery', type: 'line', dashed: true, value: (r) => r.projectedSoc },
];
const HOUSE: Series<OutlookRow>[] = [
  { label: 'Recorded', color: 'house', type: 'area', value: (r) => r.houseKw },
  { label: 'Expected', color: 'house', type: 'line', dashed: true, value: (r) => r.expectedHouseKw },
];

const REFERENCE = { stroke: 'var(--muted)', strokeWidth: 1.5 };
const LABEL = { fill: 'var(--muted)', fontSize: 12 };

/** Every six hours, without the day name: the "Tomorrow" line says where the day changes. */
function timeAxis(rows: OutlookRow[]) {
  const ticks = rows.map((r) => r.label).filter((label) => /(00|06|12|18):00$/.test(label));
  return { ticks, format: (label: string) => label.slice(-5) };
}

function Charts({ outlook, floor, now }: { outlook: Outlook; floor: number; now: number }) {
  const rows = outlookRows(outlook.hours, now);
  const axis = timeAxis(rows);
  const midnight = rows.find((r) => r.label.startsWith('Tomorrow'))?.label;
  const divider = midnight && (
    <ReferenceLine x={midnight} {...REFERENCE} strokeWidth={1} label={{ value: 'Tomorrow', position: 'insideTopLeft', ...LABEL }} />
  );
  const minimum = { value: `Minimum ${formatPct(floor)}`, position: 'insideBottomRight' as const, ...LABEL };
  const shared = { rows, x: (r: OutlookRow) => r.label };
  return (
    <div className="grid">
      <Chart title="Solar production" unit="kW" series={SOLAR} axis={axis} {...shared}>{divider}</Chart>
      <Chart title="Battery level" unit="%" series={BATTERY} axis={{ ...axis, domain: [0, 100] }} {...shared}>
        {divider}
        {floor > 0 && <ReferenceLine y={floor} {...REFERENCE} strokeDasharray="2 3" label={minimum} />}
      </Chart>
      <Chart title="House use, without the car" unit="kW" series={HOUSE} axis={axis} {...shared}>{divider}</Chart>
    </div>
  );
}

function Contents({ outlook, floor, now }: { outlook: Outlook; floor: number; now: number }) {
  const { todayForecastKwh, todayActualKwh, tomorrowForecastKwh, consumptionAvg15W, hours } = outlook;
  return (
    <>
      <Stats
        items={[
          ['Forecast today', energyOrDash(todayForecastKwh)],
          ['Produced so far', energyOrDash(todayActualKwh)],
          ['Forecast tomorrow', energyOrDash(tomorrowForecastKwh)],
          ['Using, 15-minute average', powerOrDash(consumptionAvg15W)],
        ]}
      />
      <Notice>
        Nothing is exported: once the battery is full the panels are held back, so what they produce
        can be well below the forecast.
      </Notice>
      {hours.length === 0
        ? <Notice>No hours to show yet. They appear here as the system runs.</Notice>
        : <Charts outlook={outlook} floor={floor} now={now} />}
    </>
  );
}

export function Forecast({ settings }: { settings: Settings }) {
  const { data, error, now } = useOutlook(settings);
  return (
    <>
      <SetupPrompt settings={settings} />
      {error && <Notice tone="error">Could not read the forecast: {error}</Notice>}
      {!data && !error && <Notice>Working out the forecast…</Notice>}
      {data && <Contents outlook={data} floor={settings.batteryFloorSoc} now={now} />}
      <SolarByDay settings={settings} />
    </>
  );
}
