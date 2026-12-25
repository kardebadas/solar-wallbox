import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startOcppCharger } from '../src/server/charger/ocpp.ts';
import type { SessionLog } from '../src/server/contracts.ts';
import { FakeWallbox } from '../tools/fake-wallbox.ts';

function fakeLog() {
  const started: number[] = [];
  const stopped: number[] = [];
  const log: SessionLog = {
    start: (_at, meterWh) => started.push(meterWh),
    stop: (id) => void stopped.push(id),
  };
  return { log, started, stopped };
}

export async function until(condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (condition()) return;
    await sleep(5);
  }
  assert.fail(`timed out waiting for ${what}`);
}

export async function setup(t: TestContext, stationId?: string) {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  const sessions = fakeLog();
  const options = { port: 0, stationId, idTag: 'test', sessions: sessions.log };
  const charger = await startOcppCharger(options);
  const url = `ws://127.0.0.1:${charger.port}/ocpp`;
  const wallbox = new FakeWallbox(url, 'BOX1');
  t.after(async () => {
    await wallbox.close();
    await charger.close();
  });
  const commands = () => wallbox.received.map((c) => c.method);
  /** Connects and waits until the whole on-connect setup has arrived. */
  const connect = async () => {
    const triggers = () => commands().filter((m) => m === 'TriggerMessage').length;
    const before = triggers();
    await wallbox.connect();
    await until(() => triggers() === before + 2, 'connection setup');
  };
  return { charger, wallbox, url, sessions, commands, connect };
}

export async function charging(t: TestContext) {
  const context = await setup(t);
  await context.connect();
  await context.charger.setCurrent(6);
  await context.wallbox.plugIn();
  await until(() => context.wallbox.status === 'Charging', 'charging');
  return context;
}
