import { sunOn } from '../../shared/time.ts';
import type { SunTimes, Weather } from '../../shared/types.ts';
import { formatPct, formatTemp, formatTime } from '../format.ts';
import { PROVIDERS } from '../providers.ts';
import { nextHours } from '../summary.ts';
import { Chart } from './Chart.tsx';
import { Card, Notice, Stats } from './ui.tsx';

const ALL_DAY_MS = 23 * 3_600_000;   // a day of a clock change is this long

/** The sun of today; far north or south it may not rise, or not set. */
function SunTrack({ sun, now }: { sun: SunTimes; now: number }) {
  const length = sun.sunset - sun.sunrise;
  if (length === 0) return <p>The sun does not rise today.</p>;
  if (length >= ALL_DAY_MS) return <p>The sun does not set today.</p>;
  const share = (now - sun.sunrise) / length;
  return (
    <div className="sun">
      <span>Sunrise {formatTime(sun.sunrise)}</span>
      <div className="track" aria-hidden="true">
        {share >= 0 && share <= 1 && <i style={{ left: `${share * 100}%` }} />}
      </div>
      <span>Sunset {formatTime(sun.sunset)}</span>
    </div>
  );
}

/** Only what the provider has. */
function Readings({ weather }: { weather: Weather }) {
  const { temperatureC, cloudPct } = weather;
  const items: [string, string][] = [];
  if (temperatureC !== null) items.push(['Temperature', formatTemp(temperatureC)]);
  if (cloudPct !== null) items.push(['Clouds', formatPct(cloudPct)]);
  return items.length > 0 && <Stats items={items} />;
}

/** When the forecast was fetched and whose it is, or that there is none. */
function Source({ weather: { provider, fetchedAt } }: { weather: Weather }) {
  if (fetchedAt === null) {
    return (
      <Notice>
        No weather forecast yet. Check the internet connection and <a href="#settings/weather-forecast">the provider</a>.
      </Notice>
    );
  }
  const { credit, link } = PROVIDERS[provider];
  return <p className="muted">Forecast fetched at {formatTime(fetchedAt)}. <a href={link}>{credit}</a></p>;
}

export function WeatherCard({ weather, now }: { weather: Weather | null; now: number }) {
  if (!weather) {
    return (
      <Card title="Weather">
        <Notice>No weather forecast. Set <a href="#settings/location">your location</a> first.</Notice>
      </Card>
    );
  }
  const sun = sunOn(weather, now);
  const title = weather.provider === 'met-norway' ? 'Estimated solar radiation' : 'Forecast solar radiation';
  return (
    <>
      <Card title="Weather">
        {sun && <SunTrack sun={sun} now={now} />}
        <Readings weather={weather} />
        <Source weather={weather} />
      </Card>
      {weather.hours.length > 0 && (
        <Chart
          title={title}
          unit="W/m²"
          rows={nextHours(weather, now)}
          x={(hour) => formatTime(hour.at)}
          series={[{ label: 'Radiation', color: 'solar', type: 'area', value: (h) => h.radiationWm2 }]}
        />
      )}
    </>
  );
}
