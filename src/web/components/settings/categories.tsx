import type { ReactNode } from 'react';
import type { LiveState, Settings } from '../../../shared/types.ts';
import { Notice } from '../ui.tsx';
import { About } from './About.tsx';
import { Charger } from './Charger.tsx';
import { DataSource } from './DataSource.tsx';
import { FieldsPage } from './FieldsPage.tsx';
import { Location } from './Location.tsx';
import { Security } from './Security.tsx';
import { WeatherSource } from './WeatherSource.tsx';

export interface PageProps { state: LiveState; onSettings: (settings: Settings) => void; }

export interface Category {
  id: string;                                // `#settings/<id>`
  title: string;
  intro: string;
  icon: string;                              // SVG path, 24 x 24, stroked
  page: (props: PageProps) => ReactNode;
}

export const CATEGORIES: Category[] = [
  {
    id: 'data-source', title: 'Data source', intro: 'Where the app reads your panels, grid and battery.',
    icon: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
    page: () => <DataSource />,
  },
  {
    id: 'charger', title: 'Charger', intro: 'How your wallbox connects to the app.',
    icon: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
    page: ({ state }) => <Charger status={state.charger.status} />,
  },
  {
    id: 'charging', title: 'Charging', intro: 'How much current the car may take.',
    icon: 'M13 2 4 14h6l-1 8 9-12h-6z',
    page: ({ state, onSettings }) => (
      <FieldsPage
        names={['minCurrentA', 'maxCurrentA', 'voltageV', 'importLimitW']}
        settings={state.settings}
        onSettings={onSettings}
      />
    ),
  },
  {
    id: 'smart-mode', title: 'Smart mode', intro: 'When the car charges in Smart mode.',
    icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2',
    page: ({ state, onSettings }) => (
      <FieldsPage names={['surplusLookbackDays']} gridWindow settings={state.settings} onSettings={onSettings} />
    ),
  },
  {
    id: 'solar-panels', title: 'Solar panels', intro: 'The size and direction of your panels, for the forecast.',
    icon: 'M6 4h12l3 12H3zM4.5 10h15M12 4v12M12 16v4M8 20h8',
    page: ({ state, onSettings }) => (
      <FieldsPage
        names={['pvPeakKw', 'panelTiltDeg', 'panelAzimuthDeg', 'systemEfficiencyPct', 'inverterMaxKw']}
        settings={state.settings}
        onSettings={onSettings}
      />
    ),
  },
  {
    id: 'battery', title: 'Battery', intro: 'Your house battery, and the level the car may not take it below.',
    icon: 'M3 8h15v9H3zM21 11v3M7 11v3M11 11v3',
    page: ({ state, onSettings }) => (
      <>
        {state.meter?.noSoc && <Notice>Your data source gives no battery level, so the minimum level is ignored.</Notice>}
        <FieldsPage names={['batteryKwh', 'batteryFloorSoc']} settings={state.settings} onSettings={onSettings} />
      </>
    ),
  },
  {
    id: 'location', title: 'Location', intro: 'Where the house is, for sunrise, sunset and the weather.',
    icon: 'M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11M12 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
    page: ({ state, onSettings }) => <Location settings={state.settings} onSettings={onSettings} />,
  },
  {
    id: 'weather-forecast', title: 'Weather forecast', intro: 'Who the weather and solar forecast comes from.',
    icon: 'M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z',
    page: ({ state, onSettings }) => <WeatherSource settings={state.settings} onSettings={onSettings} />,
  },
  {
    id: 'security', title: 'Security', intro: 'A password, and the names that may open this app.',
    icon: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
    page: () => <Security />,
  },
  {
    id: 'about', title: 'About', intro: 'Who made Solar Wallbox, and why.',
    icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11v6M12 7.5v.01',
    page: () => <About />,
  },
];
