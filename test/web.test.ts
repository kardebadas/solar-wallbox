import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inGridWindow } from '../src/shared/time.ts';
import type { Decision, HistoryBucket, Settings } from '../src/shared/types.ts';
import { parseLiveState } from '../src/web/api.ts';
import { applyPreset, isMapped, readingText, sameLogin, toInput } from '../src/web/components/settings/sourceModel.ts';
import { parseHosts, passwordPatch, readGridWindow, shownTimezone } from '../src/web/components/settings/systemModel.ts';
import {
  compass, explainDecision, explainSurplus, formatClock, formatDuration, formatEnergy, formatPct, formatPower, formatTick, formatWhen,
  gridWindow, parseClock,
} from '../src/web/format.ts';
import { byMonth, dayRows, outlookRows, solarShare, sumBuckets } from '../src/web/summary.ts';

const bucket = (start: number, pvKwh: number): HistoryBucket => ({
  start, pvKwh, houseKwh: 0, carKwh: 0, carSolarKwh: 0, importKwh: 0, exportKwh: 0, chargeKwh: 0, dischargeKwh: 0,
});

test('formats power and duration', () => {
  assert.equal(formatPower(450), '450 W');
  assert.equal(formatPower(3240), '3.2 kW');
  assert.equal(formatDuration(5_400_000), '1 h 30 min');
});

test('values that round to zero never show "-0" but real negatives keep their sign', () => {
  assert.equal(formatEnergy(-0.00002), '0 kWh');
  assert.equal(formatPower(-0.4), '0 W');
  assert.equal(formatPct(-0.2), '0%');
  assert.equal(formatEnergy(-1.26), '-1.3 kWh');
});

test('small axis ticks stay distinct', () => {
  assert.deepEqual([0, 0.075, 0.15, 0.225].map(formatTick), ['0', '0.075', '0.15', '0.225']);
});

test('explains a paused no-data decision differently from the minimum one', () => {
  const settings = { batteryFloorSoc: 0, importLimitW: 10350 } as Settings;
  const decision = (currentA: number): Decision => ({ currentA, surplusW: 0, reason: 'no-data' });
  assert.match(explainDecision(decision(6), settings), /minimum for safety \(6 A\)/);
  assert.match(explainDecision(decision(0), settings), /paused/);
});

test('groups daily buckets by month and keeps the total', () => {
  const days = [new Date(2026, 0, 30), new Date(2026, 0, 31), new Date(2026, 1, 1)]
    .map((date) => bucket(date.getTime(), 2));
  assert.deepEqual(byMonth(days).map((b) => b.pvKwh), [4, 2]);
  assert.equal(sumBuckets(days).pvKwh, 6);
  assert.equal(solarShare(1, 0), 0);
});

test('ignores event-stream frames that are not a live state', (t) => {
  t.mock.method(console, 'warn', () => {});
  const frame = { at: 1, settings: {}, charger: {}, decision: {} };
  assert.deepEqual(parseLiveState(JSON.stringify(frame)), frame);
  for (const bad of ['{', 'null', '{"at":1}', JSON.stringify({ ...frame, charger: null })]) {
    assert.equal(parseLiveState(bad), null);
  }
});

test('reads and writes the grid window, also past midnight', () => {
  const settings = { gridWindowStartMin: 22 * 60, gridWindowEndMin: 6 * 60 + 30 } as Settings;
  const at = (hour: number, minute = 0) => new Date(2026, 5, 15, hour, minute).getTime();
  assert.equal(gridWindow(settings), '22:00–06:30');
  assert.equal(gridWindow({ ...settings, gridWindowStartMin: 390 }), null);
  assert.deepEqual([at(21, 59), at(22), at(3), at(6, 30)].map((t) => inGridWindow(settings, t)), [false, true, true, false]);
  assert.equal(parseClock(formatClock(605)), 605);
  const decision: Decision = { currentA: 8, surplusW: 0, reason: 'grid-window' };
  assert.match(explainDecision(decision, settings), /grid window \(22:00–06:30\) at 8 A/);
  assert.match(explainDecision(decision, { ...settings, gridWindowStartMin: 390 }), /from the grid window at 8 A/);
});

test('says what Smart mode learned, or why it follows the live surplus', () => {
  const counts = { daysUsed: 7, daysWithSurplus: 3 };
  assert.equal(
    explainSurplus({ ...counts, source: 'history', startMin: 690, endMin: 855 }),
    'Smart charges from 11:30 to 14:15, learned from 7 days (3 had surplus).',
  );
  const live = { source: 'live' as const, startMin: null, endMin: null };
  assert.match(explainSurplus({ ...live, daysUsed: 7, daysWithSurplus: 1 }), /\(1 of 7 days had surplus\): Smart waits/);
  assert.match(explainSurplus({ ...live, daysUsed: 0, daysWithSurplus: 0 }), /^No day of history/);
});

test('a past day has all its quarter hours, gaps included', () => {
  const rows = dayRows([{ minute: 615, pvW: 2000, houseW: 500 }]);
  assert.equal(rows.length, 96);
  assert.deepEqual(rows[41], { label: '10:15', pvKw: 2, houseKw: 0.5 });
  assert.deepEqual(rows[42], { label: '10:30', pvKw: null, houseKw: null });
});

test('says which way the panels face and when something happens', () => {
  assert.deepEqual([0, -90, 90, -180, 180, -45].map(compass), ['south', 'east', 'west', 'north', 'north', 'south-east']);
  const now = new Date(2026, 5, 15, 22).getTime();
  assert.equal(formatWhen(new Date(2026, 5, 15, 23, 30).getTime(), now), '23:30');
  assert.equal(formatWhen(new Date(2026, 5, 16, 6).getTime(), now), 'tomorrow 06:00');
});

test('splits outlook hours into recorded and projected, joined, keeping nulls', () => {
  const at = (hour: number) => new Date(2026, 5, 15, hour).getTime();
  const hour = (h: number, projected: boolean, soc: number | null) =>
    ({ at: at(h), projected, soc, forecastPvW: null, actualPvW: projected ? null : 500, houseW: null });
  const rows = outlookRows([hour(10, false, 40), hour(11, false, 45), hour(12, true, 50), hour(24, true, null)], at(11));
  assert.deepEqual(rows.map((r) => [r.soc, r.projectedSoc]), [[40, null], [45, 45], [null, 50], [null, null]]);
  assert.deepEqual([rows[0].actualPvKw, rows[0].forecastPvKw, rows[2].actualPvKw], [0.5, null, null]);
  assert.equal(rows[3].label, 'Tomorrow 00:00');
});

test('a preset fills the rows and keeps the address; stored values are edited without the password', () => {
  const empty = { topic: '', path: '', scale: 1, invert: false };
  const view = {
    type: 'none' as const, url: 'mqtt://broker.local', username: 'me', pollSeconds: 10, statusTopic: '', hasPassword: true,
    metrics: { pvW: empty, gridW: empty, batteryW: empty, batterySoc: empty },
  };
  const draft = toInput(view);
  assert.ok(!('hasPassword' in draft) && !('password' in draft));
  const filled = applyPreset(draft, 'ngen2mqtt');
  assert.deepEqual([filled.type, filled.url, filled.statusTopic], ['mqtt', 'mqtt://broker.local', 'solar/status']);
  assert.equal(filled.metrics.gridW.topic, 'solar/grid_power');
  assert.ok(isMapped(filled, 'batterySoc') && !isMapped(applyPreset(draft, 'http'), 'pvW'));
  assert.ok(sameLogin(view, draft) && !sameLogin(view, filled));
});

test('says what a tested value means, so a wrong sign shows', () => {
  assert.equal(readingText('gridW', -1200), '1.2 kW sent to the grid');
  assert.equal(readingText('batteryW', 300), '300 W coming out of the battery');
  assert.equal(readingText('gridW', 0.2), '0 W');
  assert.equal(readingText('batterySoc', 80), '80%');
  assert.equal(readingText('pvW', null), 'nothing received');
});

test('offers the browser time zone on a new installation and sends a password only to change it', () => {
  assert.equal(shownTimezone('UTC', 'Europe/London'), 'Europe/London');
  assert.equal(shownTimezone('Europe/Paris', 'Europe/London'), 'Europe/Paris');
  assert.deepEqual(parseHosts(' Solar.Example.com,\n\nhome.example.org '), ['solar.example.com', 'home.example.org']);
  assert.deepEqual([passwordPatch('', false), passwordPatch('a', false), passwordPatch('a', true)], [{}, { password: 'a' }, { password: '' }]);
});

test('a save of the grid window sends its current too, and keeps it when switched off', () => {
  const form = new FormData();
  for (const [name, value] of [['gridFrom', '01:00'], ['gridTo', '05:30'], ['gridWindowA', '8']]) form.set(name, value);
  assert.deepEqual(readGridWindow(form), { gridWindowStartMin: 0, gridWindowEndMin: 0 });
  form.set('gridOn', 'on');
  assert.deepEqual(readGridWindow(form), { gridWindowStartMin: 60, gridWindowEndMin: 330, gridWindowA: 8 });
});
