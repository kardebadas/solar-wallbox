import type { BatteryOutlook, Outlook } from '../../shared/outlook.ts';
import type { Settings } from '../../shared/types.ts';
import { formatEnergy, formatHours, formatPct, formatPower, formatWhen } from '../format.ts';
import { useOutlook } from '../hooks.ts';
import { Card, Meter, Notice, Stats } from './ui.tsx';

export const energyOrDash = (kwh: number | null) => (kwh === null ? '—' : formatEnergy(kwh));
export const powerOrDash = (watts: number | null) => (watts === null ? '—' : formatPower(watts));

/** Without the installation's size there is nothing to estimate from. */
export function SetupPrompt({ settings: { pvPeakKw, batteryKwh } }: { settings: Settings }) {
  if (pvPeakKw > 0 && batteryKwh > 0) return null;
  const missing = [pvPeakKw > 0 ? '' : 'panel power', batteryKwh > 0 ? '' : 'battery capacity'].filter(Boolean);
  return (
    <Notice>
      Add your {missing.join(' and ')} to see forecasts and how long the battery will last.{' '}
      <a href={pvPeakKw > 0 ? '#settings/battery' : '#settings/solar-panels'}>Set up your installation</a>
    </Notice>
  );
}

function lasting(battery: BatteryOutlook, floor: number, now: number): [string, string][] {
  const { soc, hoursToFull, hoursLeftNow, hoursLeftAvg15, minimumAt } = battery;
  const full: [string, string][] = hoursToFull === null ? [] : [['Full in about', formatHours(hoursToFull)]];
  if (soc <= floor) return [...full, ['At the minimum level', 'nothing to spare']];
  const lines: [string, string | null][] = [
    ['At the current draw, lasts about', hoursLeftNow === null ? null : formatHours(hoursLeftNow)],
    ['At the 15-minute average, lasts about', hoursLeftAvg15 === null ? null : formatHours(hoursLeftAvg15)],
    ['Reaches the minimum around', minimumAt === null ? null : formatWhen(minimumAt, now)],
  ];
  return [...full, ...lines.filter((line): line is [string, string] => line[1] !== null)];
}

function Level({ battery, floor, now }: { battery: BatteryOutlook; floor: number; now: number }) {
  const lines = lasting(battery, floor, now);
  return (
    <>
      <p className="hero">{formatPct(battery.soc)}</p>
      <Meter label="Battery level" pct={battery.soc} color="battery" mark={floor} />
      <p className="muted">
        {formatEnergy(battery.usableKwh)} usable above the {formatPct(floor)} minimum, of {formatEnergy(battery.capacityKwh)}.
      </p>
      {lines.length === 0 && <p className="reason">Not discharging right now.</p>}
      <dl className="rows">
        {lines.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
    </>
  );
}

function whyNoEstimate({ batteryKwh }: Settings, noSoc?: boolean): string {
  if (noSoc) return 'The data source gives no battery level.';
  return batteryKwh > 0 ? 'Waiting for fresh battery readings.' : 'No battery capacity set yet.';
}

function Battery({ outlook, settings, now, noSoc }: {
  outlook: Outlook; settings: Settings; now: number; noSoc?: boolean;
}) {
  const { battery, consumptionNowW, consumptionAvg15W } = outlook;
  const why = whyNoEstimate(settings, noSoc);
  return (
    <Card title="Battery">
      {battery ? <Level battery={battery} floor={settings.batteryFloorSoc} now={now} /> : <p className="muted">{why}</p>}
      <Stats items={[['Using now', powerOrDash(consumptionNowW)], ['15-minute average', powerOrDash(consumptionAvg15W)]]} />
    </Card>
  );
}

function SolarToday({ outlook }: { outlook: Outlook }) {
  const { todayActualKwh, todayForecastKwh, tomorrowForecastKwh } = outlook;
  return (
    <Card title="Solar today">
      <p className="hero">{formatEnergy(todayActualKwh)} <small>produced so far</small></p>
      {todayForecastKwh !== null && todayForecastKwh > 0 && (
        <Meter label="Produced, of today's forecast" pct={(todayActualKwh / todayForecastKwh) * 100} color="solar" />
      )}
      <Stats items={[['Forecast today', energyOrDash(todayForecastKwh)], ['Forecast tomorrow', energyOrDash(tomorrowForecastKwh)]]} />
      <a href="#forecast">See it hour by hour</a>
    </Card>
  );
}

export function OutlookCards({ settings, noSoc }: { settings: Settings; noSoc?: boolean }) {
  const { data, error, now } = useOutlook(settings);
  if (error) return <Notice tone="error">Could not read the estimates: {error}</Notice>;
  if (!data) return <Notice>Working out the estimates…</Notice>;
  return (
    <>
      <Battery outlook={data} settings={settings} now={now} noSoc={noSoc} />
      <SolarToday outlook={data} />
    </>
  );
}
