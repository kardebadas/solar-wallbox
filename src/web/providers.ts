/** How each weather forecast provider is named, described and credited. */
import type { ForecastProvider } from '../shared/forecast.ts';

export const PROVIDERS: Record<ForecastProvider, { name: string; about: string; credit: string; link: string }> = {
  'open-meteo': {
    name: 'Open-Meteo',
    about: 'Radiation on your panels, clouds and temperature. No account or key.',
    credit: 'Weather data by Open-Meteo.com (CC BY 4.0).',
    link: 'https://open-meteo.com/',
  },
  'met-norway': {
    name: 'MET Norway',
    about: 'Clouds and temperature; the solar radiation is an estimate made from them. Needs your contact.',
    credit: 'Data from MET Norway (CC BY 4.0); the radiation is estimated from its cloud cover.',
    link: 'https://api.met.no/doc/License',
  },
  'forecast-solar': {
    name: 'Forecast.Solar',
    about: 'Panel power for today and tomorrow. Needs the panel peak power; no temperature or clouds. 12 requests an hour.',
    credit: 'Solar production forecast by Forecast.Solar.',
    link: 'https://forecast.solar/',
  },
};
