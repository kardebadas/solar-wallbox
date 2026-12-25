import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { test } from 'node:test';
import { setImmediate as immediate, setTimeout as sleep } from 'node:timers/promises';
import { readMeterValues } from '../src/server/charger/meterValues.ts';
import { FakeWallbox } from '../tools/fake-wallbox.ts';
import { charging, setup, until } from './ocppSupport.ts';

test('profile is sent before the remote start, then the session runs', async (t) => {
  const { charger, wallbox, commands, connect, sessions } = await setup(t);
  await connect();
  await charger.setCurrent(8.7);
  await wallbox.plugIn();
  await until(() => wallbox.status === 'Charging', 'charging');
  const sent = commands();
  assert.ok(sent.indexOf('SetChargingProfile') < sent.indexOf('RemoteStartTransaction'));
  assert.equal(wallbox.limitA, 8);
  await wallbox.sendMeterValues();
  wallbox.meterWh = 1500;
  await wallbox.sendMeterValues();
  const { powerAt, ...state } = charger.state();
  assert.deepEqual(state, { status: 'charging', powerW: 1840, currentA: 8, offeredA: 8, sessionWh: 500 });
  assert.ok(powerAt > 0 && powerAt <= Date.now());
  await sleep(10);
  assert.equal(charger.state().powerAt, powerAt);
  await wallbox.unplug();
  assert.deepEqual(sessions.stopped, [1]);
  assert.equal(charger.state().sessionWh, 0);
  assert.equal(charger.state().powerW, 0);
});

test('the power counts as current from the moment charging starts, before any MeterValues', async (t) => {
  const { charger, wallbox, connect } = await setup(t);
  await connect();
  const before = Date.now();
  await charger.setCurrent(6);
  await wallbox.plugIn();
  await until(() => charger.state().status === 'charging', 'charging');
  const { powerAt } = charger.state();
  assert.ok(powerAt >= before && powerAt <= Date.now(), `powerAt ${powerAt}`);
});

const sampledData = (wallbox: FakeWallbox) =>
  wallbox.received.filter((c) => c.params.key === 'MeterValuesSampledData').map((c) => c.params.value);

test('a refused measurand list is retried with power and energy only', async (t) => {
  const { wallbox, connect } = await setup(t);
  await connect();
  assert.deepEqual(sampledData(wallbox), ['Power.Active.Import,Energy.Active.Import.Register,Current.Import']);
  wallbox.received.length = 0;
  wallbox.rejects.add('ChangeConfiguration');
  await wallbox.close();
  await connect();
  assert.equal(sampledData(wallbox)[1], 'Power.Active.Import,Energy.Active.Import.Register');
});

test('a limit of 0 never starts a plugged-in car', async (t) => {
  const { charger, wallbox, commands, connect } = await setup(t);
  await connect();
  await charger.setCurrent(0);
  await wallbox.plugIn();
  await sleep(100);
  await charger.setCurrent(0);
  assert.ok(!commands().includes('RemoteStartTransaction'));
  assert.equal(wallbox.limitA, 0);
});

test('a limit of 0 pauses and keeps the transaction open', async (t) => {
  const { charger, wallbox, connect, sessions } = await setup(t);
  await connect();
  await charger.setCurrent(6);
  await wallbox.plugIn();
  await until(() => wallbox.status === 'Charging', 'charging');
  await charger.setCurrent(0);
  await until(() => charger.state().status === 'suspendedEVSE', 'pause');
  assert.equal(wallbox.transactionId, 1);
  assert.deepEqual(sessions.stopped, []);
});

test('a rejected profile is not recorded, starts nothing and is retried', async (t) => {
  const { charger, wallbox, commands, connect } = await setup(t);
  await connect();
  wallbox.rejects.add('SetChargingProfile');
  await charger.setCurrent(10);
  await wallbox.plugIn();
  await sleep(100);
  assert.equal(charger.state().offeredA, 0);
  assert.ok(!commands().includes('RemoteStartTransaction'));
  wallbox.rejects.delete('SetChargingProfile');
  await charger.setCurrent(10);
  assert.equal(charger.state().offeredA, 10);
  await until(() => wallbox.status === 'Charging', 'charging');
});

test('reconnect re-applies the limit; a new process adopts the open transaction', async (t) => {
  const { charger, wallbox, commands, connect, sessions } = await setup(t);
  await connect();
  await charger.setCurrent(12);
  await wallbox.plugIn();
  await until(() => wallbox.status === 'Charging', 'charging');
  await wallbox.close();
  await until(() => charger.state().status === 'offline', 'offline');
  assert.equal(charger.state().powerW, 0);
  wallbox.limitA = null;   // as after a reboot of the box
  wallbox.received.length = 0;
  await connect();
  assert.equal(wallbox.limitA, 12);
  assert.ok(!commands().includes('RemoteStartTransaction'));

  const second = await setup(t);
  second.wallbox.status = 'Charging';
  second.wallbox.transactionId = 42;
  await second.connect();
  await second.charger.setCurrent(7);
  await second.wallbox.sendMeterValues();
  second.wallbox.meterWh += 200;
  await second.wallbox.sendMeterValues();
  assert.equal(second.charger.state().sessionWh, 200);
  assert.ok(!second.commands().includes('RemoteStartTransaction'));
  await second.wallbox.unplug();
  assert.deepEqual(second.sessions.stopped, [42]);
  assert.deepEqual(sessions.started.length, 1);
});

test('only the configured station id may connect', async (t) => {
  const { wallbox, url } = await setup(t, 'BOX1');
  await assert.rejects(new FakeWallbox(url, 'OTHER').connect());
  await wallbox.connect();
});

test('without a station id a second charger is refused', async (t) => {
  const { url, connect } = await setup(t);
  await connect();
  await assert.rejects(new FakeWallbox(url, 'OTHER').connect());
});

test('a rejected 0 A stops the transaction, and a later limit starts again', async (t) => {
  const { charger, wallbox, sessions } = await charging(t);
  wallbox.rejects.add('SetChargingProfile');
  await charger.setCurrent(0);
  await until(() => wallbox.status === 'Finishing', 'stop');
  assert.deepEqual(sessions.stopped, [1]);
  wallbox.rejects.clear();
  await charger.setCurrent(6);
  await until(() => wallbox.status === 'Charging', 'restart');
  assert.equal(sessions.started.length, 2);
});

test('a transaction started by the box while 0 A is rejected is stopped', async (t) => {
  const { charger, wallbox, connect, sessions } = await setup(t);
  wallbox.rejects.add('SetChargingProfile');
  await connect();
  await charger.setCurrent(0);
  await wallbox.plugIn();
  await wallbox.startTransaction();
  await until(() => sessions.stopped.length === 1, 'stop');
});

test('an accepted but ignored 0 A stops after the grace period and two samples', async (t) => {
  const { charger, wallbox, commands } = await charging(t);
  const realNow = Date.now.bind(Date);
  let later = 0;
  t.mock.method(Date, 'now', () => realNow() + later);
  wallbox.ignoresProfiles = true;
  await charger.setCurrent(0);
  await wallbox.sendMeterValues();   // still ramping down
  await wallbox.sendMeterValues();
  later = 15_000;
  await wallbox.sendMeterValues();   // one lagging sample is not proof
  await charger.setCurrent(0);
  assert.ok(!commands().includes('RemoteStopTransaction'));
  await wallbox.sendMeterValues();
  await until(() => wallbox.status === 'Finishing', 'stop');
});

test('0 A arriving while a limit is in flight cancels the remote start', async (t) => {
  const { charger, wallbox, commands, connect } = await setup(t);
  await connect();
  await wallbox.plugIn();
  const first = charger.setCurrent(6);
  await immediate();
  await Promise.all([first, charger.setCurrent(0)]);
  assert.equal(commands().filter((m) => m === 'SetChargingProfile').length, 2);
  assert.ok(!commands().includes('RemoteStartTransaction'));
  assert.equal(wallbox.limitA, 0);
});

test('a malformed upgrade path does not take the server down', async (t) => {
  const { charger, connect } = await setup(t);
  const socket = createConnection(charger.port, '127.0.0.1');
  socket.end('GET /ocpp/%E0%A4%A HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
  socket.resume();
  await once(socket, 'close');
  await connect();
});

test('meter values in kW, kWh and per phase', () => {
  const sampledValue = [
    { value: '1.5', unit: 'kWh' },
    { value: '1.4', unit: 'kW', measurand: 'Power.Active.Import' },
    { value: '6.1', measurand: 'Current.Import', phase: 'L1' },
    { value: '0', measurand: 'Current.Import', phase: 'L2' },
  ];
  assert.deepEqual(readMeterValues([{ timestamp: '', sampledValue }]), { energyWh: 1500, powerW: 1400, currentA: 6.1 });
});

test('a new station id and id tag count without a restart, keeping the connected charger', async (t) => {
  const { charger, wallbox, commands, connect } = await setup(t);
  await connect();
  assert.equal(charger.connectedId(), 'BOX1');
  charger.identify({ stationId: 'BOX2', idTag: 'new-tag' });
  assert.equal(charger.connectedId(), 'BOX1');
  await charger.setCurrent(6);
  await wallbox.plugIn();
  await until(() => commands().includes('RemoteStartTransaction'), 'remote start');
  assert.deepEqual(wallbox.received.find((c) => c.method === 'RemoteStartTransaction')?.params.idTag, 'new-tag');
  await wallbox.close();
  await until(() => charger.connectedId() === null, 'disconnect');
  await assert.rejects(wallbox.connect());
});
