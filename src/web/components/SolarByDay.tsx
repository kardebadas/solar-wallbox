import { ReferenceArea } from 'recharts';
import type { SurplusDay } from '../../shared/surplus.ts';
import type { Settings } from '../../shared/types.ts';
import { describeDay, formatClock, formatWeekday } from '../format.ts';
import { useSurplus } from '../hooks.ts';
import { dayRows, type DayRow } from '../summary.ts';
import { Chart, type Series } from './Chart.tsx';
import { Notice } from './ui.tsx';

const SERIES: Series<DayRow>[] = [
  { label: 'Production', color: 'solar', type: 'area', value: (r) => r.pvKw },
  { label: 'House, without the car', color: 'house', type: 'line', value: (r) => r.houseKw },
];
const AXIS = { ticks: ['00:00', '06:00', '12:00', '18:00'] };
const LAST_MINUTE = 24 * 60 - 15;   // the axis ends at 23:45

function Day({ day }: { day: SurplusDay }) {
  const { surplusStart, surplusEnd } = day;
  return (
    <Chart
      title={formatWeekday(day.day)}
      unit="kW"
      note={describeDay(day)}
      rows={dayRows(day.points)}
      x={(r) => r.label}
      series={SERIES}
      axis={AXIS}
    >
      {surplusStart !== null && surplusEnd !== null && (
        <ReferenceArea
          x1={formatClock(surplusStart)}
          x2={formatClock(Math.min(surplusEnd, LAST_MINUTE))}
          fill="var(--battery)"
          fillOpacity={0.18}
        />
      )}
    </Chart>
  );
}

/** The days Smart mode learned from, newest first. */
export function SolarByDay({ settings }: { settings: Settings }) {
  const { data, error } = useSurplus(settings);
  return (
    <>
      <h2>Solar by day</h2>
      {error && <Notice tone="error">Could not read the past days: {error}</Notice>}
      {data?.days.length === 0 && <Notice>Days appear here once one has been recorded from morning to evening.</Notice>}
      <div className="grid">
        {data?.days.map((day) => <Day key={day.day} day={day} />)}
      </div>
    </>
  );
}
