/** What the real wallbox did that a textbook one does not. */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Store } from '../src/server/store/db.ts';
import type { Settings } from '../src/shared/types.ts';
import { charging, setup, until } from './ocppSupport.ts';

/** Moves the server's clock; returns how to move it further. */
function clock(t: TestContext) {
  const realNow = Date.now.bind(Date);
  let ahead = 0;
  t.mock.method(Date, 'now', () => realNow() + ahead);
  return (ms: number) => void (ahead += ms);
}

/** Charging, with the box stuck there at 0 A. */
async function stuck(t: TestContext) {
  t.mock.method(console, 'error', () => {});
  const context = await setup(t);
  const { charger, wallbox, connect } = context;
  wallbox.ignoresZero = true;
  wallbox.holdsStart = true;   // no transaction id: it is behind the offline queue
  await connect();
  await charger.setCurrent(6);
  await wallbox.plugIn();
  await until(() => charger.state().status === 'charging', 'charging');
  const advance = clock(t);
  const resets = () => context.commands().filter((m) => m === 'Reset').length;
  return { ...context, advance, resets };
}

test('old meter values from the offline queue are answered and change nothing', async (t) => {
  const { charger, wallbox, commands } = await charging(t);
  await wallbox.sendMeterValues();
  wallbox.meterWh += 500;
  await wallbox.sendMeterValues();
  const before = charger.state();
  await sleep(10);
  await wallbox.sendOldMeterValues();
  assert.deepEqual(charger.state(), before);
  assert.ok(!commands().includes('RemoteStopTransaction'));
});

test('old meter values give no transaction id and neither prove nor disprove a pause', async (t) => {
  const { charger, wallbox, commands, advance } = await stuck(t);
  await charger.setCurrent(0);
  advance(15_000);
  await wallbox.sendMeterValues();   // 6 A: one of the two samples of proof
  await wallbox.sendOldMeterValues();
  assert.equal(charger.state().powerW, 1380);
  await wallbox.sendMeterValues();
  await charger.setCurrent(0);
  assert.ok(!commands().includes('RemoteStopTransaction'), 'no id was adopted from the queue');
});

test('a replayed start and stop are history, and unknown or colliding ids are harmless', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const store = new Store(':memory:', {} as Settings);
  t.after(() => store.close());
  const day = 86_400_000;
  const live = store.start(Date.now() - 1000, 2000);
  store.stop(live, Date.now() - 3 * day, 5);   // a replayed stop with the same id
  store.stop(999, Date.now() - 3 * day, 5);
  assert.equal(store.sessions(30, Date.now())[0].end, null);
  store.start(Date.now() - 3 * day, 100);      // a replayed start
  for (const session of store.sessions(30, Date.now())) {
    assert.ok(session.end === null || session.end >= session.start);
  }
});

test('an old StartTransaction while nothing is running opens no session', async (t) => {
  const { charger, wallbox, connect } = await setup(t);
  await connect();
  await wallbox.plugIn();
  const timestamp = new Date(Date.now() - 86_400_000).toISOString();
  await wallbox.call('StartTransaction', { connectorId: 1, idTag: 'old', meterStart: 5, timestamp });
  wallbox.meterWh = 3000;
  await wallbox.sendMeterValues();
  assert.equal(charger.state().sessionWh, 0);
});

test('still charging a minute after 0 A with no transaction id: one soft reset, then back to normal', async (t) => {
  const { charger, wallbox, commands, advance, resets } = await stuck(t);
  await charger.setCurrent(0);
  advance(30_000);
  await charger.setCurrent(0);
  assert.equal(resets(), 0);
  advance(30_000);
  wallbox.received.length = 0;
  await charger.setCurrent(0);
  assert.equal(resets(), 1);
  await until(() => charger.state().status === 'preparing' && wallbox.limitA === 0, 'back after the reset');
  assert.ok(commands().includes('ChangeConfiguration'));
  assert.ok(!commands().includes('RemoteStartTransaction'));
  wallbox.holdsStart = false;
  await charger.setCurrent(8);
  await until(() => wallbox.transactionId !== null && charger.state().status === 'charging', 'restart');
  assert.equal(wallbox.currentA, 8);
});

test('the reset is not repeated within ten minutes', async (t) => {
  const { charger, wallbox, advance, resets } = await stuck(t);
  wallbox.rejects.add('Reset');
  await charger.setCurrent(0);
  advance(60_000);
  await charger.setCurrent(0);
  advance(9 * 60_000);
  await charger.setCurrent(0);
  assert.equal(resets(), 1);
  advance(60_000);
  await charger.setCurrent(0);
  assert.equal(resets(), 2);
});

test('a live transaction id is stopped first; a rejected stop goes on to the reset', async (t) => {
  const { charger, wallbox, commands, advance, resets } = await stuck(t);
  await wallbox.sendMeterValues();
  await wallbox.call('MeterValues', {   // fresh, with an id the box will not stop
    connectorId: 1,
    transactionId: 7,
    meterValue: [{ timestamp: new Date().toISOString(), sampledValue: [{ value: '1' }] }],
  });
  await charger.setCurrent(0);
  advance(60_000);
  await charger.setCurrent(0);
  assert.ok(commands().includes('RemoteStopTransaction'));
  advance(10_000);
  await charger.setCurrent(0);
  assert.equal(resets(), 0, 'the stop gets about 30 s');
  advance(20_000);
  await charger.setCurrent(0);
  assert.equal(resets(), 1);
});

test('a stop that is accepted but changes nothing is followed by the reset', async (t) => {
  const { charger, wallbox, commands, advance, resets } = await stuck(t);
  wallbox.transactionId = 7;
  await wallbox.sendMeterValues();
  wallbox.transactionId = null;
  await charger.setCurrent(0);
  wallbox.transactionId = 7;
  await charger.setCurrent(0);
  advance(60_000);
  wallbox.sendStatus = async () => {};   // the status never leaves Charging
  await charger.setCurrent(0);
  assert.ok(commands().includes('RemoteStopTransaction'));
  assert.equal(resets(), 0);
  advance(30_000);
  await charger.setCurrent(0);
  assert.equal(resets(), 1);
});

test('the remote start carries no profile of its own, so later limits are never held back', async (t) => {
  const { charger, wallbox } = await charging(t);
  const start = wallbox.received.find((c) => c.method === 'RemoteStartTransaction');
  assert.deepEqual(Object.keys(start!.params), ['connectorId', 'idTag']);
  await charger.setCurrent(16);
  assert.equal(wallbox.currentA, 16);
});

test('a replayed stop with the id of the open transaction leaves it open', async (t) => {
  const { charger, wallbox, connect, sessions } = await setup(t);
  wallbox.status = 'Charging';
  wallbox.transactionId = 42;   // adopted: opened before this server started
  await connect();
  const replayed = (transactionId: number) => wallbox.call('StopTransaction', {
    transactionId, meterStop: 5, timestamp: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  });
  await wallbox.sendMeterValues();
  await replayed(42);
  wallbox.meterWh += 200;
  await wallbox.sendMeterValues();
  assert.equal(charger.state().sessionWh, 200);
  wallbox.transactionId = null;
  await wallbox.startTransaction();   // one of our own: the log gives it id 1
  await replayed(1);
  wallbox.meterWh += 100;
  await wallbox.sendMeterValues();
  assert.equal(charger.state().sessionWh, 100);
  assert.deepEqual(sessions.stopped, [42]);   // by the new start only
});

test('a charger clock more than 2 minutes off is warned about once', async (t) => {
  const { wallbox, connect } = await setup(t);
  await connect();
  const warn = t.mock.method(console, 'warn', () => {});
  const status = (agoMs: number) => wallbox.call('StatusNotification', {
    connectorId: 1, errorCode: 'NoError', status: 'Available', timestamp: new Date(Date.now() - agoMs).toISOString(),
  });
  await status(60_000);
  assert.equal(warn.mock.callCount(), 0);
  await status(600_000);
  await status(600_000);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0].arguments[0]), /clock is off/);
});
