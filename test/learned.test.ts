/** Smart mode with learned surplus hours, or following the live surplus without them. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ControlInput } from '../src/server/contracts.ts';
import { decide, houseW, SURPLUS_HOLD_MS } from '../src/server/control/decide.ts';
import { ControlLoop } from '../src/server/control/loop.ts';
import { DEFAULT_SETTINGS } from '../src/server/store/settings.ts';
import type { SurplusWindow } from '../src/shared/surplus.ts';
import type { MeterReading, Settings } from '../src/shared/types.ts';
import { fakeCharger, local, memoryStore } from './support.ts';

const COUNTS = { daysUsed: 7, daysWithSurplus: 3 };
const HISTORY: SurplusWindow = { ...COUNTS, source: 'history', startMin: 690, endMin: 855 };   // 11:30 to 14:15
const LIVE: SurplusWindow = { ...COUNTS, source: 'live', startMin: null, endMin: null };
const GRID: Partial<Settings> = { gridWindowStartMin: 480, gridWindowEndMin: 600, gridWindowA: 10 };
const NOON = local(6, 15, 12);

interface Case {
  at?: number;
  learned?: SurplusWindow;
  settings?: Partial<Settings>;
  meter?: Partial<MeterReading> | null;
  input?: Partial<ControlInput>;
}

/** 500 W of panels and nothing from battery or grid, unless the case says so; sun from 7 to 19. */
function expect({ at = NOON, learned = HISTORY, settings, meter, input }: Case, currentA: number, reason: string) {
  const sun = { sunrise: new Date(at).setHours(7, 0), sunset: new Date(at).setHours(19, 0) };
  const decision = decide({
    now: at,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    meter: meter === null ? null : { pvW: 500, gridW: 0, batteryW: 0, batterySoc: 50, at, ...meter },
    chargerPowerW: 0, previousA: 0, previousReason: 'waiting-surplus', changedAt: 0, chargerPowerAt: at, sun,
    learned, surplusAt: 0,
    ...input,
  });
  assert.deepEqual([decision.currentA, decision.reason], [currentA, reason], new Date(at).toString());
}

const RICH = { pvW: 4000, batteryW: -3500 };

test('learned hours: nothing outside them, however much sun; as before inside', () => {
  expect({ at: local(6, 15, 11, 29), meter: RICH }, 0, 'waiting-surplus-hour');
  expect({ at: local(6, 15, 11, 30) }, 6, 'minimum');
  expect({ at: local(6, 15, 14, 14), meter: RICH }, 15, 'surplus');
  expect({ at: local(6, 15, 14, 15), meter: RICH, input: { previousA: 15 } }, 0, 'waiting-surplus-hour');
});

test('learned hours: a stale or missing meter gives the minimum inside and nothing outside', () => {
  expect({ meter: null }, 6, 'no-data');
  expect({ meter: { at: NOON - 600_000 } }, 6, 'no-data');
  expect({ at: local(6, 15, 9), meter: null }, 0, 'waiting-surplus-hour');
});

test('live: nothing until the measured surplus reaches the minimum current', () => {
  expect({ learned: LIVE, meter: { pvW: 1879, batteryW: -1379 } }, 0, 'waiting-surplus');
  expect({ learned: LIVE, meter: { pvW: 1880, batteryW: -1380 } }, 6, 'surplus');
});

test('live: a full battery with curtailed panels is surplus too, so the probe can start', () => {
  expect({ learned: LIVE, meter: { batterySoc: 100 } }, 6, 'minimum');
});

test('live: a running charge stops only after ten minutes without surplus', () => {
  const running = (ago: number) => ({
    learned: LIVE, meter: { pvW: 500, batteryW: 900 },
    input: { previousA: 6, chargerPowerW: 1380, surplusAt: NOON - ago },
  });
  expect(running(30_000), 6, 'minimum');
  expect(running(SURPLUS_HOLD_MS - 1), 6, 'minimum');
  expect(running(SURPLUS_HOLD_MS), 0, 'waiting-surplus');
});

test('live: a stale or missing meter gives nothing', () => {
  const input = { previousA: 10, surplusAt: NOON - 30_000 };
  expect({ learned: LIVE, meter: null, input }, 0, 'no-data');
  expect({ learned: LIVE, meter: { at: NOON - 600_000 }, input }, 0, 'no-data');
});

test('the grid window charges outside the learned hours and without live surplus', () => {
  for (const learned of [HISTORY, LIVE]) {
    expect({ at: local(6, 15, 9), learned, settings: GRID }, 10, 'grid-window');
  }
  expect({ at: local(6, 15, 9), learned: LIVE, settings: GRID, meter: null }, 6, 'no-data');
});

test('off, fast, night, the battery floor and the grid limit still override', () => {
  expect({ settings: { mode: 'off' }, meter: RICH }, 0, 'off');
  expect({ at: local(6, 15, 9), settings: { mode: 'fast' } }, 31, 'fast');
  expect({ learned: LIVE, settings: { mode: 'fast' } }, 31, 'fast');
  expect({ at: local(6, 15, 20) }, 0, 'night');
  expect({ at: local(6, 15, 9), settings: { batteryFloorSoc: 60 } }, 0, 'battery-low');
  expect({ settings: { batteryFloorSoc: 60 } }, 0, 'battery-low');
  expect({ settings: { importLimitW: 1000 } }, 0, 'grid-limit');
  expect({ learned: LIVE, meter: RICH, settings: { importLimitW: 1000 } }, 0, 'grid-limit');
});

test('readings older than a stop do not restart the charge', () => {
  const changedAt = NOON - 1000;
  expect({ learned: LIVE, meter: { ...RICH, at: changedAt }, input: { changedAt } }, 0, 'waiting-surplus');
});

test('the learned hours follow the local clock across a change to summer time', (t) => {
  const before = process.env.TZ;
  process.env.TZ = 'Europe/London';
  t.after(() => {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  });
  // 11:30 in London is 11:30 UTC on 28 March 2026 and 10:30 UTC on the 29th.
  expect({ at: Date.UTC(2026, 2, 28, 11, 29) }, 0, 'waiting-surplus-hour');
  expect({ at: Date.UTC(2026, 2, 28, 11, 30) }, 6, 'minimum');
  expect({ at: Date.UTC(2026, 2, 29, 10, 29) }, 0, 'waiting-surplus-hour');
  expect({ at: Date.UTC(2026, 2, 29, 10, 30) }, 6, 'minimum');
});

test('the loop remembers when there was last surplus and holds the charge ten minutes', async () => {
  let now = NOON;
  let meter = { pvW: 3000, gridW: 0, batteryW: -2500, batterySoc: 50 };
  const loop = new ControlLoop({
    meters: { read: () => ({ ...meter, at: now }) },
    charger: fakeCharger(1380),
    store: memoryStore(),
    weather: { current: () => null },
    decide, houseW,
    learned: () => LIVE,
    now: () => now,
  });
  const offered = async () => {
    await loop.tick();
    now += 30_000;
    return loop.state().decision.currentA;
  };
  assert.ok((await offered()) >= 6);
  meter = { pvW: 200, gridW: 0, batteryW: 1680, batterySoc: 50 };
  const without: number[] = [];
  for (let i = 0; i < 21; i++) without.push(await offered());
  assert.deepEqual(without, [...Array<number>(19).fill(6), 0, 0]);
});
