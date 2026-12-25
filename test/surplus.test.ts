/** The pure rules that learn the surplus hours from past days. */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/server/store/settings.ts';
import { hasSurplus, learnedWindow, learnSurplus, type Quarter } from '../src/shared/surplus.ts';
import { local } from './support.ts';

const NOW = local(6, 15, 12);
const NEED = { minCurrentA: 6, voltageV: 230 };

/** Quarter hours of one day from 08:00 to 17:00, with surplus inside each `[from, to)` in minutes. */
function day(month: number, date: number, ...surplus: [number, number][]): Quarter[] {
  return Array.from({ length: 36 }, (_, i) => {
    const minute = 8 * 60 + i * 15;
    const inside = surplus.some(([from, to]) => minute >= from && minute < to);
    return { at: local(month, date, 0, minute), pvW: inside ? 3000 : 200, houseW: 400, batterySoc: 50 };
  });
}

const learn = (days: Quarter[][], surplusLookbackDays = 7, now = NOW) =>
  learnSurplus(days.flat(), { ...DEFAULT_SETTINGS, surplusLookbackDays }, now);

const hours = (days: Quarter[][], lookback?: number) => {
  const { window } = learn(days, lookback);
  return [window.source, window.startMin, window.endMin, window.daysUsed, window.daysWithSurplus];
};

test('surplus is enough for the minimum current, or a full battery with the house covered', () => {
  const has = (pvW: number, houseW: number, batterySoc: number) => hasSurplus({ pvW, houseW, batterySoc }, NEED);
  assert.equal(has(1880, 500, 50), true);
  assert.equal(has(1879, 500, 50), false);
  assert.equal(has(500, 600, 98), true);
  assert.equal(has(500, 601, 98), false);
  assert.equal(has(500, 500, 97.9), false);
  assert.equal(has(300, 250, 100), true);
  assert.equal(has(299, 0, 100), false);
  assert.equal(has(500, 500, 0), false);   // no state of charge reads 0: never "full"
});

test('a day starts its surplus at two quarters in a row and ends at the last two', () => {
  const [stats] = learn([day(6, 14, [540, 555], [600, 630], [720, 735], [840, 885])]).days;
  assert.deepEqual([stats.productionStart, stats.surplusStart, stats.surplusEnd], [480, 600, 885]);
  assert.equal(stats.day, local(6, 14));
  assert.equal(stats.points.length, 36);
  assert.ok(Math.abs(stats.houseKwh - 3.6) < 1e-9);
  const [single] = learn([day(6, 14, [600, 615])]).days;
  assert.deepEqual([single.surplusStart, single.surplusEnd], [null, null]);
});

test('quarters either side of a gap in the recording are not in a row', () => {
  const gap = day(6, 14, [600, 615], [630, 645]).filter(({ at }) => at !== local(6, 14, 10, 15));
  assert.equal(learn([gap]).days[0].surplusStart, null);
});

test('only days before today with enough data count, gaps allowed, 60 days back at most', () => {
  const full = (month: number, date: number) => day(month, date, [600, 720]);
  const today = full(6, 15);
  const tooShort = full(6, 14).slice(0, 27);
  const enough = full(6, 13).slice(0, 28);
  const report = learn([full(4, 16), full(4, 15), full(6, 1), enough, tooShort, today]);
  assert.deepEqual(report.days.map((d) => d.day), [local(6, 13), local(6, 1), local(4, 16)]);
  assert.deepEqual(learn([full(6, 13), full(6, 14)], 1).days.map((d) => d.day), [local(6, 14)]);
});

test('the window is the median of the days with surplus; an even count takes the narrower hours', () => {
  const three = [day(6, 12, [600, 840]), day(6, 13, [660, 900]), day(6, 14, [720, 780])];
  assert.deepEqual(hours(three), ['history', 660, 840, 3, 3]);
  const four = [...three, day(6, 11, [630, 960])];
  assert.deepEqual(hours(four), ['history', 660, 840, 4, 4]);
});

test('a third of the days must have had surplus, else the live surplus is followed', () => {
  const without = (from: number, count: number) => Array.from({ length: count }, (_, i) => day(6, from - i));
  const sunny = day(6, 14, [600, 720]);
  assert.deepEqual(hours([sunny, day(6, 13, [600, 720]), day(6, 12, [600, 720]), ...without(11, 4)]), ['history', 600, 720, 7, 3]);
  assert.deepEqual(hours([sunny, day(6, 13, [600, 720]), ...without(12, 5)]), ['live', null, null, 7, 2]);
  assert.deepEqual(hours([sunny, ...without(13, 2)]), ['history', 600, 720, 3, 1]);
  assert.deepEqual(hours([day(6, 14)]), ['live', null, null, 1, 0]);
  assert.deepEqual(hours([]), ['live', null, null, 0, 0]);
});

test('hours that do not overlap would leave an empty window: follow the live surplus instead', () => {
  assert.equal(learnedWindow([
    { surplusStart: 480, surplusEnd: 540 }, { surplusStart: 840, surplusEnd: 900 },
  ]).source, 'live');
});

function london(t: TestContext): void {
  const before = process.env.TZ;
  process.env.TZ = 'Europe/London';
  t.after(() => {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  });
}

test('days and clock times stay right across a change to summer time', (t) => {
  london(t);
  // 29 March 2026 has 23 hours: 10:00 local is 10:00 UTC before it and 09:00 UTC from it on.
  const report = learn([day(3, 28, [600, 720]), day(3, 29, [600, 720]), day(3, 30, [600, 720])], 7, local(3, 31, 0, 30));
  assert.deepEqual(report.days.map((d) => [d.day, d.surplusStart, d.surplusEnd]), [
    [local(3, 30), 600, 720], [local(3, 29), 600, 720], [local(3, 28), 600, 720],
  ]);
});
