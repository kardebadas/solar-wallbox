/** Copies the 15-minute energies of an evcc database into our 30 s samples. */
import { DatabaseSync } from 'node:sqlite';
import { TICK_S, toWatts } from '../../shared/energy.ts';
import { QUARTER_S } from '../../shared/surplus.ts';
import type { Sample } from '../../shared/types.ts';
import { retentionStart, type Store } from './db.ts';

const KINDS = ['home', 'grid', 'pv', 'battery', 'loadpoint'] as const;
const IN_KINDS = KINDS.map((kind) => `'${kind}'`).join();
const QUARTERS_PER_COMMIT = 96;

/** `energy` is what the meter delivered or imported, `return_energy` the other direction. */
interface Flow { kwh: number; backKwh: number; soc: number | null; }
type Slot = { at: number } & Partial<Record<(typeof KINDS)[number], Flow>>;   // at: seconds, slot start
interface Row extends Flow { ts: number; kind: (typeof KINDS)[number]; }

// evcc names the kind in `group` (several meters of one kind are added up); else it is the `name`.
const SELECT = `
  SELECT m.ts AS ts,
    CASE WHEN e."group" IN (${IN_KINDS}) THEN e."group"
      WHEN COALESCE(e."group", '') NOT IN ('meter', 'consumer', 'forecast', 'temperature') THEN e.name END AS kind,
    TOTAL(m.energy) AS kwh, TOTAL(m.return_energy) AS backKwh, AVG(m.soc_temp) AS soc
  FROM meters m JOIN entities e ON e.id = m.meter
  WHERE m.ts >= ? GROUP BY m.ts, kind HAVING kind IN (${IN_KINDS}) ORDER BY m.ts`;

function readSlots(db: DatabaseSync, since: number): Slot[] {
  const slots = new Map<number, Slot>();
  for (const { ts, kind, kwh, backKwh, soc } of db.prepare(SELECT).all(since) as unknown as Row[]) {
    const slot = slots.get(ts) ?? { at: ts };
    slots.set(ts, slot);
    slot[kind] = { kwh, backKwh, soc };
  }
  return [...slots.values()];
}

const net = (flow: Flow | undefined): number => (flow ? flow.kwh - flow.backKwh : 0);

/** How the SoC (taken at the start of each slot) moved with the flow of the slot before. */
function movement(before: Slot, after: Slot): number {
  const from = before.battery?.soc ?? null;
  const to = after.battery?.soc ?? null;
  if (after.at - before.at !== QUARTER_S || from === null || to === null) return 0;
  return net(before.battery) * (to - from);
}

/** 1 when `energy` charges the battery, -1 when it discharges it. */
function chargeSign(slots: Slot[]): number {
  const sign = Math.sign(slots.slice(1).reduce((sum, slot, i) => sum + movement(slots[i], slot), 0));
  if (sign === 0 && slots.some((slot) => net(slot.battery) !== 0)) {
    throw new Error('cannot tell charging from discharging: the battery level (soc_temp) does not move with the energy');
  }
  return sign;
}

/** One quarter hour as samples; nothing without both the house and the panels. */
function toSamples(slot: Slot, sign: number): Sample[][] {
  const { at, home, pv, grid, battery, loadpoint } = slot;
  if (!home || !pv) return [];
  const watts = (kwh: number) => toWatts(kwh, QUARTER_S) + 0; // no -0
  const flows = {
    pvW: watts(pv.kwh),
    houseW: watts(home.kwh),
    gridW: watts(net(grid)),
    batteryW: watts(-sign * net(battery)),   // negative = charging
    batterySoc: battery?.soc ?? 0,
    carW: watts(loadpoint?.kwh ?? 0),
    offeredA: 0,
  };
  return [Array.from({ length: QUARTER_S / TICK_S }, (_, i) => ({ at: (at + i * TICK_S) * 1000, ...flows }))];
}

/** Returns the rows added. Recorded quarter hours and data past the retention period are left out. */
export function importEvcc(path: string, store: Pick<Store, 'importQuarters'>, now: number): number {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const slots = readSlots(db, Math.ceil(retentionStart(now) / 1000));
    const sign = chargeSign(slots);
    let added = 0;
    // A day per transaction, so a running server can record in between.
    for (let i = 0; i < slots.length; i += QUARTERS_PER_COMMIT) {
      const day = slots.slice(i, i + QUARTERS_PER_COMMIT);
      added += store.importQuarters(day.flatMap((slot) => toSamples(slot, sign)));
    }
    return added;
  } finally {
    db.close();
  }
}
