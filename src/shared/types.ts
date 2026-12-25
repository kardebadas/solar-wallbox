import type { ForecastProvider } from './forecast.ts';

export type Mode = 'off' | 'solar' | 'fast';

export interface Settings {
  mode: Mode;
  minCurrentA: number;       // default 6
  maxCurrentA: number;       // default 31
  voltageV: number;          // default 230
  batteryFloorSoc: number;   // default 0 = no floor
  importLimitW: number;      // default 10350
  pvPeakKw: number;          // installed panel peak power, default 0
  panelTiltDeg: number;      // default 30
  panelAzimuthDeg: number;   // 0 = south, -90 = east, 90 = west (Open-Meteo), default 0
  systemEfficiencyPct: number; // default 80
  inverterMaxKw: number;     // 0 = no cap
  batteryKwh: number;        // usable capacity, default 0
  gridWindowStartMin: number; // minutes after local midnight, default 0
  gridWindowEndMin: number;   // default 0; start == end means no window
  gridWindowA: number;        // current guaranteed inside the window, default 6
  surplusLookbackDays: number; // days Smart mode learns the surplus hours from, default 7
  latitude: number;
  longitude: number;
  forecastProvider: ForecastProvider; // default 'open-meteo'
  forecastContact: string;   // email or website, sent to MET Norway only, default ''
}

export interface MeterReading {
  pvW: number;
  gridW: number;             // import positive
  batteryW: number;          // negative = charging
  batterySoc: number;        // 0..100
  at: number;                // epoch ms of the oldest of the four values
  noSoc?: boolean;           // the source has no state of charge: ignore batterySoc (0) and the minimum level
}

export type ChargerStatus =
  | 'offline' | 'available' | 'preparing' | 'charging' | 'suspendedEV'
  | 'suspendedEVSE' | 'finishing' | 'faulted' | 'unavailable';

export interface ChargerState {
  status: ChargerStatus;
  powerW: number;
  powerAt: number;           // epoch ms of powerW; now when not charging (known to be 0)
  currentA: number;          // measured
  offeredA: number;          // last limit we set
  sessionWh: number;         // 0 when no session
  powerEstimated?: boolean;
}

export interface SunTimes { sunrise: number; sunset: number; }   // epoch ms

export interface WeatherHour { at: number; cloudPct: number; radiationWm2: number; temperatureC: number; }

export interface Weather {
  provider: ForecastProvider;
  fetchedAt: number | null;  // null until there is a forecast
  days: SunTimes[];          // yesterday, today and two more, computed from the location; read with sunOn
  hours: WeatherHour[];
  temperatureC: number | null;   // null when the provider has none, like the one below
  cloudPct: number | null;
}

export type DecisionReason =
  | 'off' | 'fast' | 'night' | 'no-data' | 'battery-low'
  | 'minimum' | 'surplus' | 'probing' | 'grid-limit' | 'grid-window'
  | 'waiting-surplus' | 'waiting-surplus-hour';

export interface Decision { currentA: number; surplusW: number; reason: DecisionReason; }

export interface LiveState {
  at: number;
  settings: Settings;
  meter: MeterReading | null;
  houseW: number;            // consumption without the car
  charger: ChargerState;
  decision: Decision;
  weather: Weather | null;
}

export interface Sample {
  at: number; pvW: number; houseW: number; gridW: number; batteryW: number;
  batterySoc: number; carW: number; offeredA: number;
}

export interface HistoryBucket {
  start: number;             // epoch ms, local hour or local day
  pvKwh: number; houseKwh: number; carKwh: number; carSolarKwh: number;
  importKwh: number; exportKwh: number; chargeKwh: number; dischargeKwh: number;
}

export interface Session {
  id: number; start: number; end: number | null; kwh: number; solarPct: number;
}

export type Scenario = 'sunny' | 'cloudy' | 'variable' | 'recorded';

export interface SimulateRequest { scenario: Scenario; date?: string; startSoc?: number; settings?: Partial<Settings>; }

export interface SimulateResult {
  series: Sample[];
  totals: { carKwh: number; carSolarKwh: number; importKwh: number; pvKwh: number };
}
