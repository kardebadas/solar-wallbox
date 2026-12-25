# solar-wallbox — design

A free, self-hosted alternative for one job: charge an EV through an OCPP 1.6J
wallbox from a home solar + battery system, with a small web UI. Independent
implementation; no code, assets or name from other charging products.

```
inverter/meters ──MQTT──▶ solar-wallbox ◀──OCPP 1.6J (websocket)── wallbox
Open-Meteo ──HTTPS──▶          │
                               ├── SQLite (samples, sessions, settings)
                               └── HTTP + SSE ──▶ React UI
```

## Target installation (what it must work with)

- Single-phase house, 230 V. Hybrid inverter with battery, **zero export**: the grid
  never shows surplus, and with a full battery the panels are curtailed.
- Wallbox Pulsar Max (firmware 6.x) over OCPP 1.6J. It ignores decimal amps. With
  OCPP on it waits for the server to authorise (needs `RemoteStartTransaction`), and
  it offers 32 A for the first seconds of a session unless a charging profile is
  already set.
- Seen on the real wallbox (firmware 6.14):
  - After a long time without a server it replays a queue of offline `MeterValues` (days
    old, 0 W, under a transaction id the server never issued), one about every 1.6 s for many
    minutes. Status and command replies are live; the new `StartTransaction` waits behind
    the queue.
  - A `TxDefaultProfile` takes effect about 30 s after `RemoteStartTransaction`; until then
    the car draws 32 A.
  - A 0 A profile is `Accepted` and shows in `GetCompositeSchedule`, yet the status stays
    `Charging` and the car keeps drawing about 6 A.
  - `Reset` `Soft` ends the charge at once and it comes back waiting for authorisation.
  - `MeterValues` are per phase (L1, L2, L3); it allows offline transactions and local
    authorisation.
- A bridge already publishes meter values to MQTT, about every 10 s, retained:
  `<prefix>/pv_power`, `/grid_power` (W, import positive), `/battery_power`
  (W, negative = charging), `/battery_soc` (%), `/status` (`online`/`offline`).

## Layout

```
src/shared/types.ts            all cross-module types (below)
src/shared/energy.ts           TICK_S, clamp, toKwh, carSolarW (use these, do not repeat them)
src/shared/limits.ts           METER_STALE_MS, accepted setting ranges
src/shared/time.ts             local calendar maths, sunOn(weather, at)
src/server/contracts.ts        server interfaces: Charger, SessionLog, Meters, ControlInput (types only)
src/server/main.ts             wiring only
src/server/config.ts           environment → Config, validated
src/server/control/decide.ts   pure controller
src/server/control/loop.ts     30 s tick
src/server/meters/mqtt.ts      MQTT → MeterReading
src/server/meters/demo.ts      simulated live meters (DEMO=1)
src/server/charger/ocpp.ts     OCPP central system → Charger
src/server/weather/openMeteo.ts
src/server/store/db.ts         SQLite: schema, samples, sessions, settings, history, retention
src/server/api/routes.ts       REST + SSE + static files
src/server/sim/plant.ts        house/PV/battery model
src/server/sim/simulate.ts     runs decide() over a day
src/web/                       Vite root: index.html, main.tsx, App.tsx, components/, api.ts, format.ts
tools/fake-wallbox.ts          OCPP client that behaves like a wallbox, for dev and tests
test/                          node:test files, *.test.ts
```

Single `package.json`, `"type": "module"`. No workspaces, no build step for the
server. `tsc --noEmit` type-checks; Vite builds the web app to `dist/web`.

Scripts: `dev:server`, `dev:web`, `build`, `start`, `test` (`node --test`),
`lint`, `typecheck`, `dup` (`jscpd --threshold 0 src tools`), `check` (all four).

Dependencies: `fastify`, `@fastify/static`, `mqtt`, `ocpp-rpc`, `react`,
`react-dom`, `recharts`. Dev: `typescript`, `vite`, `@vitejs/plugin-react`,
`eslint`, `typescript-eslint`, `jscpd`, `@types/node`, `@types/react`,
`@types/react-dom`. Latest stable versions.

## Shared types (`src/shared/types.ts`, verbatim)

```ts
export type Mode = 'off' | 'solar' | 'fast';

export interface Settings {
  mode: Mode;
  minCurrentA: number;       // default 6
  maxCurrentA: number;       // default 31
  voltageV: number;          // default 230
  batteryFloorSoc: number;   // default 0 = no floor
  importLimitW: number;      // default 10350
  latitude: number;
  longitude: number;
}

export interface MeterReading {
  pvW: number;
  gridW: number;             // import positive
  batteryW: number;          // negative = charging
  batterySoc: number;        // 0..100
  at: number;                // epoch ms of the oldest of the four values
  noSoc?: boolean;           // the source has no state of charge: batterySoc is 0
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
}

export interface SunTimes { sunrise: number; sunset: number; }   // epoch ms

export interface WeatherHour { at: number; cloudPct: number; radiationWm2: number; temperatureC: number; }

export interface Weather {
  fetchedAt: number;
  days: SunTimes[];          // yesterday, today and two more; read with sunOn
  hours: WeatherHour[];
  temperatureC: number;
  cloudPct: number;
}

export type DecisionReason =
  | 'off' | 'fast' | 'night' | 'no-data' | 'battery-low'
  | 'minimum' | 'surplus' | 'probing' | 'grid-limit';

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
```

## Controller

```ts
export interface ControlInput {
  now: number;
  settings: Settings;
  meter: MeterReading | null;
  chargerPowerW: number;
  previousA: number;          // current offered on the last tick
  previousReason: DecisionReason; // reason of the last tick
  changedAt: number;          // epoch ms the offered current last changed, 0 = never
  chargerPowerAt: number;     // epoch ms of chargerPowerW
  sun: SunTimes | null;       // today
}
export function decide(input: ControlInput): Decision;
export function houseW(meter: MeterReading, carW: number): number; // max(0, pv + battery + grid - car)
export const SETTLE_MS = 15_000;
// METER_STALE_MS = 90_000, in src/shared/limits.ts
```

In order:

1. `off` → 0 A.
2. `fast` → no meter or older than `METER_STALE_MS`: `minCurrentA`, `no-data` (the grid
   limit cannot be checked). Else the settle rule (3.4), then `maxCurrentA` and the
   grid-limit guard.
3. `solar`:
   1. Night (`now < sunrise` or `now >= sunset`) → 0 A, `night`. If `sun` is null,
      daylight means `meter.pvW > 50`.
   2. No meter or older than `METER_STALE_MS` → `minCurrentA`, `no-data` (never more).
      With `sun` null as well → 0 A, `no-data`. But with `batteryFloorSoc > 0` and
      `previousReason` `battery-low`, stay at 0 A, `battery-low`: a data gap never
      overrides the floor.
   3. Battery floor: if `batteryFloorSoc > 0` and SoC is below it → 0 A,
      `battery-low`; if `previousReason` is `battery-low`, resume only at floor + 3.
   4. Settle: act only on readings that reflect the last command. If `meter.at` or
      `chargerPowerAt` is before `changedAt + SETTLE_MS`, keep `previousA` (within
      min..max, or 0) and `previousReason`, without the grid guard. If the charger power is
      still that old `METER_STALE_MS` after the change, use `minCurrentA`, `no-data` (0 A
      if `previousA` is 0). Exception: `previousA` 0 and `chargerPowerW` 0 already match,
      however old the charger reading, so an idle silent charger can restart.
   5. `surplusW = chargerPowerW - batteryW - gridW`. `surplusA = floor(surplusW / voltageV)`.
   6. Probe (curtailed PV is invisible): if SoC ≥ 98, grid import ≤ 100 W, battery
      discharge ≤ 100 W and `previousA ≥ minCurrentA` → allow one amp more than
      `previousA`, but never more than 2 A above what the car actually draws
      (`floor(chargerPowerW / voltageV) + 2`). Reason `probing` when this wins.
   7. Result = surplus (or probe) clamped to `[minCurrentA, maxCurrentA]`. Reason
      `minimum` when the floor of 6 A is what applies, else `surplus` / `probing`.

**The minimum is unconditional in daylight**: the owner wants 6 A from sunrise to
sunset whatever the weather, drawing from battery or grid if the panels fall short.
Only mode off, the optional battery floor and the grid import limit override it.

Grid-limit guard (all charging modes): `headroomA = floor((importLimitW - (gridW -
chargerPowerW)) / voltageV)`. If the result exceeds it, use it; if it is below
`minCurrentA`, 0 A, `grid-limit`. Skipped when there is no fresh meter.

Power goes up and down on every tick (30 s) with settled readings: no averaging.

## Charger (`charger/ocpp.ts`)

```ts
export interface Charger {
  state(): ChargerState;
  setCurrent(amps: number): Promise<void>;   // 0 = pause
  close(): Promise<void>;
}
export interface OcppOptions { port: number; stationId?: string; idTag: string; sessions: SessionLog; }
export interface SessionLog {
  start(at: number, meterWh: number): number;               // returns transaction id
  stop(transactionId: number, at: number, meterWh: number): void;
}
export function startOcppCharger(options: OcppOptions): Promise<Charger>;
```

- Websocket, subprotocol `ocpp1.6`, path ends in the station id. With `stationId`
  set, reject every other id. One charger.
- Answer BootNotification, Heartbeat, StatusNotification, Authorize,
  StartTransaction, StopTransaction, MeterValues, DataTransfer. Use `ocpp-rpc`
  strict mode where the charger's messages allow it.
- On every connection: ask for power, energy and current every 10 s
  (`ChangeConfiguration`; if the list is refused, ask for power and energy only), trigger a StatusNotification and MeterValues, and
  re-send the current limit. A charger that rejects any of these must not break the
  connection.
- Limit = `SetChargingProfile`, `TxDefaultProfile`, unit A, integer. **Send the
  profile before** `RemoteStartTransaction`, so a session does not stay at 32 A (the real box
  still takes about 30 s to apply it).
- `RemoteStartTransaction` when the limit is > 0, the car is connected (`preparing`)
  and no transaction is open. Never when the limit is 0.
- Limit 0 pauses the charge; the transaction stays open. If the 0 A profile is refused,
  times out, or is ignored (still drawing on two samples 10 s or more after it was
  accepted), `RemoteStopTransaction`; a later limit > 0 starts again.
- A 0 A limit is only honoured if the charger leaves `charging`, with or without meter
  samples. Still `charging` about a minute later: `RemoteStopTransaction` if a transaction
  id is known; if none is, or about 30 s after a stop that was rejected or changed nothing,
  `Reset` `Soft`, at most once in 10 minutes, logged as an error.
- A `MeterValues` entry more than 2 minutes old (offline queue) is answered and otherwise
  ignored: no power, current, energy, `powerAt`, transaction id or pause judgement. An old
  `StartTransaction` while the connector is `available` or `preparing` is logged as history,
  never held open. A stop for another id, or dated before the open transaction began (for one
  already open at connect: before we heard of it), leaves the open transaction alone, and the
  session log ignores a stop older than the session.
- A live `StatusNotification` dated more than 2 minutes from server time logs one warning:
  the charger's clock is off.
- An idle connector (`available`, `preparing`) closes the open session.
- On the change to `charging`, `powerAt` is now (0 W until the first MeterValues).
- Disconnected → state `offline`, power and current 0.
- Verify the MeterValues units (W/kW, Wh/kWh) and handle both.

## Meters

```ts
export interface Meters { read(): MeterReading | null; close(): Promise<void>; }
export function startMqttMeters(options: { url: string; prefix: string }): Meters;
export function startDemoMeters(options: { charger: () => ChargerState; sun?: () => SunTimes | null }): Meters;
```

Ignore retained messages (they can be hours old). `read()` is `null` until all four
values have arrived, and again after `status` = `offline` or a closed MQTT connection
(all values are dropped). `at` is the time of the OLDEST of the four values, so one
that stops updating makes the reading stale. Non-numeric payloads are ignored.

## Weather

`startWeather(location: () => { latitude: number; longitude: number })` →
`{ current(): Weather | null; refresh(): Promise<void>; close(): void }`.
Open-Meteo (`/v1/forecast`, no key): `daily=sunrise,sunset`,
`hourly=cloud_cover,shortwave_radiation,temperature_2m`,
`current=temperature_2m,cloud_cover`, `timeformat=unixtime`, `timezone=auto`,
`forecast_days=3`. Refresh hourly and on location change; keep the last good answer
on failure. "Today" is the day entry matching the current date, not always index 0.

## Loop

Every 30 s (and right after a settings change): read meter, charger state, sun times
and settings → `decide` → `charger.setCurrent` → store a `Sample` → publish
`LiveState` to SSE clients. Never two ticks at once. No sample without a meter, nor with one older than
`METER_STALE_MS`. A `setCurrent` not settled after 10 s is given up.
On SIGTERM/SIGINT: set 0 A, then close.

Fast mode lasts for one plug-in: when a tick sees the charger go from a plugged-in state
(`preparing`, `charging`, `suspendedEV`, `suspendedEVSE`, `finishing`) to `available` and
the mode is `fast`, it saves `solar` before deciding. Going through `offline` or
`unavailable`, or an app restart, is not an unplug.

## Store (`node:sqlite`)

Tables `samples` (primary key = epoch seconds), `sessions`, `settings` (one JSON
row). Retention: delete samples and finished sessions older than 12 months, at start
and daily. Energy = sum(W) × 30 s. `carSolarKwh` per sample =
`clamp(carW - max(0, batteryW) - max(0, gridW), 0, carW)`. History groups by local
hour for `days <= 2`, else by local day (process `TZ`).

## HTTP API

| Route | |
|---|---|
| `GET /api/state` | `LiveState` |
| `GET /api/events` | SSE, one `LiveState` per message; ends when the password changes |
| `PUT /api/settings` | `Partial<Settings>`, JSON-schema validated, returns `Settings` |
| `GET /api/history?days=1..366` | `HistoryBucket[]` |
| `GET /api/sessions?days=1..366` | `Session[]`, newest first |
| `POST /api/simulate` | `SimulateRequest` → `SimulateResult` |
| `GET /*` | built web app |

Only `application/json` bodies (blocks cross-site form posts). Optional
`UI_PASSWORD` environment variable → HTTP Basic auth on everything.

Against DNS rebinding, the `Host` header must be an IP address, `localhost`,
`*.local`, `*.lan` or a name in `ALLOWED_HOSTS` (comma-separated); else 403.

## Simulation

`sim/plant.ts` models one 30 s step: PV for the time of day and scenario
(deterministic, seeded — no `Math.random`), house load, a battery (10 kWh, 6 kW)
that absorbs surplus and covers deficit, **zero export with curtailment**, and a car
that draws the offered current (0.2 s of lag ignored). `sim/simulate.ts` runs
`decide` over a whole day with it. `recorded` replays the PV and house values of a
stored day. The demo meters use the same plant in real time.

`sim/simulate.ts` exports:

```ts
export function simulate(request: SimulateRequest, base: { settings: Settings; sun: SunTimes; recorded?: Sample[] }): SimulateResult;
```

`request.settings` overrides `base.settings`; the mode defaults to `solar`.

## Configuration (environment)

`MQTT_URL`, `MQTT_PREFIX` (default `solar`), `OCPP_PORT` (8887), `HTTP_PORT`
(7070), `STATION_ID` (optional), `ID_TAG` (`solar-wallbox`), `DATA_DIR` (`./data`),
`LATITUDE`, `LONGITUDE` (first-run defaults; editable in the UI), `UI_PASSWORD`, `ALLOWED_HOSTS`,
`DEMO` (`1` = simulated meters, no MQTT), `TZ`.

## Web UI

English, with en-GB formatting. Clean, one screen on a phone, light and dark. The modes
`off` / `solar` / `fast` are shown as `Off` / `Smart` / `Fast`. Tabs:

- **Now**: energy flow (panels, house, battery, grid, car with live values);
  charger card with mode switch `Off` / `Smart` / `Fast`, power, current,
  session energy, status and a plain sentence explaining the decision; weather card
  (sunrise, sunset, clouds, temperature, radiation forecast).
- **History**: range 1 / 7 / 30 / 70 / 365 days; energy charts (panels, car,
  car from solar, import, export, battery) and the session list.
- **Simulation**: scenario, date for `recorded`, battery start, settings overrides;
  chart of PV against offered current and totals.
- **Settings**: the `Settings` fields.

Live data through `EventSource('/api/events')`; say so when the connection drops.

## Deployment

Multi-stage `Dockerfile` (Node 24 slim), non-root, `HEALTHCHECK` on `/api/state`,
data in a `/data` volume. `docker-compose.yml`: host ports from `UI_PORT` /
`OCPP_PORT` (defaults 7070 / 8887), `restart: unless-stopped`, json-file log cap.

## Out of scope

Three-phase switching, several chargers or vehicles, tariffs, exporting, OCPP 2.0,
user accounts.

## Installation data, outlook and PWA (second iteration)

### Settings (added; 0 = not configured)

Add to `Settings` in `src/shared/types.ts`, in this order after `importLimitW`:

```ts
  pvPeakKw: number;          // installed panel peak power, default 0
  panelTiltDeg: number;      // default 30
  panelAzimuthDeg: number;   // 0 = south, -90 = east, 90 = west (Open-Meteo), default 0
  systemEfficiencyPct: number; // default 80
  inverterMaxKw: number;     // 0 = no cap
  batteryKwh: number;        // usable capacity, default 0
```

`SETTING_RANGES` (`src/shared/limits.ts`): pvPeakKw 0..100, panelTiltDeg 0..90,
panelAzimuthDeg -180..180, systemEfficiencyPct 30..100, inverterMaxKw 0..100,
batteryKwh 0..500. `batteryFloorSoc` is shown as "Minimum battery level": the car
stops below it and the estimates treat it as empty. Stored settings from before get
the defaults.

### `src/shared/outlook.ts` (verbatim)

```ts
export interface OutlookHour {
  at: number;                  // start of the hour, epoch ms
  forecastPvW: number | null;  // from the weather forecast; null if not configured
  actualPvW: number | null;    // recorded average; null in the future
  houseW: number | null;       // recorded average, or the expected value in the future
  soc: number | null;          // recorded, or projected in the future
  projected: boolean;
}

export interface BatteryOutlook {
  soc: number;
  capacityKwh: number;
  usableKwh: number;               // stored energy above the minimum level
  hoursLeftNow: number | null;     // at the current net draw; null when not discharging
  hoursLeftAvg15: number | null;   // at the average net draw of the last 15 minutes
  hoursToFull: number | null;      // null when not charging
  minimumAt: number | null;        // when the projection first reaches the minimum
}

export interface Outlook {
  hours: OutlookHour[];                  // local today 00:00 to the end of tomorrow
  todayForecastKwh: number | null;
  todayActualKwh: number;
  tomorrowForecastKwh: number | null;
  consumptionNowW: number | null;        // everything consumed, car included
  consumptionAvg15W: number | null;
  battery: BatteryOutlook | null;        // null without batteryKwh or a fresh meter
}
```

Route `GET /api/outlook` → `Outlook`.

- Forecast PV: Open-Meteo hourly `global_tilted_irradiance` with `tilt` and
  `azimuth` from the settings; `W = pvPeakKw * GTI * efficiency / 100`, capped at
  `inverterMaxKw`. Refetch when tilt, azimuth or location change. Open-Meteo's hourly
  radiation is the average of the hour *before* its timestamp.
- Consumption = `pv + battery + grid` (car included). Net draw = `battery + grid`.
- Expected house load per future hour: average of that hour of day over the last
  7 days of samples (car excluded), else the last-15-minutes average, else null.
- SoC projection: from the current SoC, per hour `(forecastPv - expectedHouse)`,
  clamped between the minimum level and 100 %. Zero export: surplus above 100 % is
  lost.
- With zero export the panels are curtailed when the battery is full, so actual can
  be well below forecast; the UI says so.

### Charger power estimate

A wallbox may deliver no live MeterValues for hours (queued offline data). When the
status is `charging` and the measured power is 0 W (as on the change to `charging`) or older
than 30 s, the loop uses
`offeredA * voltageV` as the charger power (timestamp: now) for the controller, the
live state and the samples, and sets `ChargerState.powerEstimated: true` (add
`powerEstimated?: boolean` to `ChargerState`). The UI labels it "estimated".

With a fresh meter the estimate is never more than everything being consumed
(`pv + battery + grid`): a car may draw less than offered, and the surplus worked
out from the offer alone would then grow every tick up to the maximum current.

### Grid charging window (Smart mode only)

Settings added after `batteryKwh`:

```ts
  gridWindowStartMin: number; // minutes after local midnight, default 0
  gridWindowEndMin: number;   // default 0; start == end means no window
  gridWindowA: number;        // current guaranteed inside the window, default 6
```

Start and end are integers 0..1439, `gridWindowA` an integer 6..32. Inside
`[start, end)` local time (start > end wraps past midnight) the car gets at least
`gridWindowA` (clamped to min..max), also at night, with no surplus, or with neither
meter nor sun times; more surplus gives more. `DecisionReason` `grid-window` when the
window is what sets the current. Still above it: mode off, the battery floor and the
grid import limit. With a stale or missing meter the current is `minCurrentA`, never
more. Outside the window nothing changes.

The app only sets the charger's current: at night a hybrid inverter may supply the
car from the house battery first, so set a minimum battery level to protect it.

### PWA

Installable from Chrome on a phone (needs HTTPS in front of the app). Web manifest
with 192 and 512 px PNG icons (one maskable), `display: standalone`, theme colour,
`apple-touch-icon`; the manifest link uses `crossorigin="use-credentials"` so it
works behind an authenticating proxy. A small service worker caches the app shell
only, never `/api/*`, and never serves a stale shell when the network answers.

## Smart mode learns the surplus hours (third iteration)

Smart must not start the car just because the sun is up. It charges only in the
hours in which the last days really had solar surplus.

**Setting** `surplusLookbackDays` (integer 1..14, default 7; the form offers 1, 3 and 7).

**Learned window** (`src/shared/surplus.ts` for types and pure rules):

- Days used: the most recent `surplusLookbackDays` local days **before today** that
  have data (at least 28 of the 36 quarter hours between 08:00 and 17:00), looking
  back at most 60 days. Gaps are allowed.
- Work on 15-minute averages. `houseW` never includes the car.
- A quarter hour **has surplus** when `pvW - houseW >= minCurrentA * voltageV`, or
  when the battery is full (`batterySoc >= 98`) and the panels cover the house
  (`pvW >= 300` and `pvW >= houseW - 100`), because a zero-export inverter then
  curtails the panels and hides the surplus.
- Per day: `productionStart` = first quarter hour with `pvW > 100`; `surplusStart`
  = start of the first two consecutive surplus quarter hours; `surplusEnd` = end of
  the last two consecutive ones. All in minutes after local midnight, or null.
- Window: when at least `ceil(daysUsed / 3)` days had surplus, `startMin` is the
  median `surplusStart` and `endMin` the median `surplusEnd` of those days (on an
  even count take the later start and the earlier end). Source `history`.
  Otherwise, with no days, or when the medians cross (days with surplus at quite
  different times would leave an empty window), both are null and the source is `live`.
- Computed once per local day and again when the settings it depends on change.

**Decision in mode `solar`:**

- Source `history`: outside `[startMin, endMin)` the current is 0, reason
  `waiting-surplus-hour`. Inside, Smart behaves as before (minimum current, more
  with surplus, stale meter -> minimum).
- Source `live`: 0 A (reason `waiting-surplus`) until the measured surplus reaches
  the minimum current; once charging, stop only after the surplus has stayed below
  it for 10 minutes. Stale meter -> 0 A. "Surplus" is the same rule as for a quarter
  hour above, curtailed panels included: with a full battery and zero export the
  measured surplus alone would never start the car.
- Unchanged and still overriding: `off`, `fast`, the grid charging window (it may
  charge outside the learned window), the battery floor, the grid import limit and
  night.

**API** `GET /api/surplus` -> `{ window: { startMin, endMin, source, daysUsed,
daysWithSurplus }, days: SurplusDay[] }` where `SurplusDay` = `{ day, productionStart,
surplusStart, surplusEnd, pvKwh, houseKwh, points: { minute, pvW, houseW }[] }`.

**UI:** the lookback setting; on the Now tab a sentence such as "Smart charges from
11:30 to 14:15, learned from 7 days (3 had surplus)" or the `live` explanation; on
the Forecast tab "Solar by day": for each day used, a chart of production and house
consumption with the surplus period shaded, and the times as text. The Smart mode
description and decision sentences must match.

**Import from evcc** (`tools/import-evcc.ts <path to evcc.db>`, included in the
Docker image): opens the evcc database read-only and copies its `meters` table
(15-minute energies; `entities` names home, grid, pv, battery, loadpoint) into
`samples`, one row per 30 s of each quarter hour so that energy totals stay right.
The kind is the entity's `group` when that is one of those five, else its `name`.
`INSERT OR IGNORE`, and a quarter hour that already has any sample is skipped whole:
recorded samples are at other seconds, and adding to them would count energy twice.
Skips data older than the retention period and quarter hours without home and pv. Work out which battery
column is charging from the data (`soc_temp` rising), do not guess. Prints how many
rows it added. README documents it.

## Configurable data source and settings by category (fourth iteration)

Nothing about one particular installation may be fixed in code: other people have
other bridges, inverters and batteries.

### Data source

Types, verbatim, in `src/shared/source.ts`:

```ts
export const METRICS = ['pvW', 'gridW', 'batteryW', 'batterySoc'] as const;
export type Metric = (typeof METRICS)[number];
export interface MetricSource {
  topic: string;   // MQTT topic; unused for HTTP
  path: string;    // dot path in the JSON payload or response, e.g. "Body.Data.P_PV" or "meters.0.power"; MQTT '' = the payload is the number
  scale: number;   // multiplier, e.g. 1000 when the source gives kW; default 1
  invert: boolean; // flip the sign
}
export interface SourceConfig {
  type: 'none' | 'mqtt' | 'http';
  url: string;         // broker URL, or the URL that returns JSON
  username: string;
  pollSeconds: number; // http only, 2..60, default 10
  statusTopic: string; // mqtt only, optional: payload "offline" forgets all readings
  metrics: Record<Metric, MetricSource>;
}
export interface SourceView extends SourceConfig { hasPassword: boolean }
export interface SourceInput extends SourceConfig { password?: string } // absent = keep, '' = remove
export interface SourceTest { values: Record<Metric, number | null>; error: string | null }
```

- Signs after scale and invert: grid import positive, battery discharge positive,
  panels clamped at 0, state of charge 0..100.
- A metric is mapped when `topic` (mqtt) or `path` (http) is not empty. `pvW` and
  `gridW` are required. Unmapped battery metrics read 0 (no battery). Without
  a mapped state of charge the minimum battery level is ignored and there is no
  battery estimate.
- MQTT: retained messages ignored, one timestamp per metric, as today.
- HTTP: GET `url` every `pollSeconds`, timeout 5 s, no redirects, at most 1 MB.
  With a username: basic auth. With a password and no username: `Authorization:
  Bearer <password>`. A failed poll just lets the readings age.
- Stored in its own SQLite row, never inside `Settings` or `LiveState`. The
  password is never returned by the API and never logged.
- With nothing stored it is derived from `MQTT_URL` and `MQTT_PREFIX` (topics
  `<prefix>/pv_power`, `/grid_power`, `/battery_power`, `/battery_soc`,
  `/status`), so existing installs keep working. `MQTT_URL` is optional: without
  it the type is `none` and there are no readings. Demo mode ignores the source.
- The stored password is reused by `PUT` and test only when `type`, `url` and
  `username` are unchanged, so it cannot be sent to another server.

API: `GET /api/source` -> `SourceView`; `PUT /api/source` (`SourceInput`) ->
`SourceView`, validates and switches the source without restarting the app; `POST
/api/source/test` (`SourceInput`) -> `SourceTest`, reads for up to 15 s and saves
nothing; `GET /api/info` -> `{ ocppPort: number; stationId: string | null }` (the
connected charger). Same guards as the other routes.

### Settings by category

Layout in the style of Radarr and Sonarr. From 900 px wide: a left sidebar with
two groups, **Monitor** (Now, Forecast, History, Simulation) and **Settings** (one
entry per category). On a phone: the bottom tabs stay and Settings opens a list of
categories. Routes `#settings/<category>`. Each category is its own page with a
short introduction, field hints and its own Save.

| Category | Content |
|---|---|
| Data source | type, preset (ngen2mqtt, other MQTT, HTTP JSON), address, login, one row per metric (topic or path, scale, invert), **Test** showing the values read, Save |
| Charger | the OCPP address to type into the wallbox (`ws://<this host>:<ocppPort>/`), connected or not, station id |
| Charging | minimum and maximum current, voltage, grid import limit |
| Smart mode | surplus lookback days, grid charging window |
| Solar panels | peak power, tilt, direction, efficiency, inverter limit |
| Battery | capacity, minimum level |
| Location | latitude, longitude |

The mode (Off / Smart / Fast) stays on the Now tab. With source type `none` the Now
tab links to Data source.

### No .env needed

Most people do not know what an environment file is. Everything a user configures
is in Settings; a fresh install is `docker compose up -d` and the web page.

Types, verbatim, in `src/shared/system.ts`:

```ts
export interface SystemView {
  timezone: string;       // IANA name, e.g. "Europe/London"
  stationId: string;      // '' = accept any charger
  idTag: string;          // at most 20 characters
  allowedHosts: string[]; // Host names accepted besides IPs, localhost, *.local, *.lan
  hasPassword: boolean;
}
export interface SystemInput {
  timezone: string; stationId: string; idTag: string; allowedHosts: string[];
  password?: string;      // absent = keep, '' = remove
}
```

`GET /api/system` -> `SystemView`; `PUT /api/system` (`SystemInput`) -> `SystemView`,
applied without restart. The password is stored hashed (scrypt), never returned or
logged. A list of allowed hosts that would reject the address of the request
making the change is refused. `tools/reset-password.ts` (in the image) removes a
forgotten password. `GET /api/health` needs no password and is what the Docker
health check calls.

`TZ`, `STATION_ID`, `ID_TAG`, `ALLOWED_HOSTS`, `UI_PASSWORD`, `MQTT_*`, `LATITUDE`
and `LONGITUDE` become optional **seeds**: on the first start where nothing is
stored they are saved, and from then on only Settings counts. Ports and the data
folder stay deployment options with working defaults.

UI: Location gets the time zone (prefilled with the browser's); Charger gets the
station id and id tag; a new category **Security** has the password and the
allowed host names.

## Choice of weather forecast provider (fifth iteration)

A provider may be blocked in some country or go away, so the owner can choose.
All three are free and need no key.

| `forecastProvider` | Source | Notes |
|---|---|---|
| `open-meteo` (default) | current behaviour | radiation on the panel plane |
| `met-norway` | `api.met.no` Locationforecast 2.0 compact | cloud and temperature only: estimate radiation on the panel plane from the sun's position and the cloud cover, and say it is an estimate. Terms of service: identifying `User-Agent` with the owner's contact, coordinates with at most 4 decimals, never ask again before `Expires`, send `If-Modified-Since`. Check the live terms. |
| `forecast-solar` | `api.forecast.solar/estimate/:lat/:lon/:tilt/:azimuth/:kWp?time=iso8601` | PV power directly, today and tomorrow, 12 requests an hour per address, needs the panel power. No temperature or clouds. It can answer 422 for some places: show its message. |

- New settings `forecastProvider` (default `open-meteo`) and `forecastContact`
  (string, default '', email or website). `met-norway` cannot be saved without a
  contact; it is sent to MET Norway only. Never put a default address in the code.
- **Sunrise and sunset are computed in the app** (pure function, tested against
  known values including polar day and night) for every provider, so the night
  rule keeps working when a provider is down or blocked.
- Missing values are null, never invented: the UI hides temperature and clouds
  when the provider has none.
- A failing provider keeps the last forecast, is retried no sooner than every 10
  minutes, and never blocks the control loop. No automatic switch of provider.
- `GET /api/forecast/status` -> `{ provider, fetchedAt: number | null, error:
  string | null }`.
- UI: a settings category **Weather forecast** (provider, one line about each,
  contact field, state of the last fetch and its error). The weather card names the
  source with its attribution.
