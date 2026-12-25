import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { HistoryBucket, Sample, Session, Settings } from '../../shared/types.ts';
import type { SessionLog } from '../contracts.ts';
import { carSolarW, toKwh } from '../../shared/energy.ts';
import { QUARTER_S, type Quarter } from '../../shared/surplus.ts';
import { rangeStart } from '../../shared/time.ts';
import { historyBuckets } from './energy.ts';

const RETENTION_MONTHS = 12;
const PRUNE_EVERY_MS = 24 * 3_600_000;
const BUSY_TIMEOUT_MS = 5000;

const SCHEMA = `
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS samples (
    at INTEGER PRIMARY KEY, pv_w REAL NOT NULL, house_w REAL NOT NULL, grid_w REAL NOT NULL,
    battery_w REAL NOT NULL, battery_soc REAL NOT NULL, car_w REAL NOT NULL, offered_a INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, started_at INTEGER NOT NULL, ended_at INTEGER,
    meter_start_wh REAL NOT NULL, meter_stop_wh REAL
  );
  CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS config (name TEXT PRIMARY KEY, json TEXT NOT NULL);
`;

const SELECT_SAMPLES = `
  SELECT at * 1000 AS at, pv_w AS pvW, house_w AS houseW, grid_w AS gridW, battery_w AS batteryW,
    battery_soc AS batterySoc, car_w AS carW, offered_a AS offeredA
  FROM samples WHERE at >= ? AND at < ? ORDER BY samples.at`;

const SELECT_QUARTERS = `
  SELECT samples.at / ${QUARTER_S} * ${QUARTER_S * 1000} AS at, AVG(pv_w) AS pvW, AVG(house_w) AS houseW,
    AVG(battery_soc) AS batterySoc
  FROM samples WHERE at >= ? AND at < ? GROUP BY samples.at / ${QUARTER_S} ORDER BY samples.at / ${QUARTER_S}`;

interface SessionRow { id: number; start: number; end: number | null; meterStart: number; meterStop: number | null; }

const toSeconds = (ms: number): number => Math.ceil(ms / 1000);

const sampleValues = (s: Sample) =>
  [Math.floor(s.at / 1000), s.pvW, s.houseW, s.gridW, s.batteryW, s.batterySoc, s.carW, s.offeredA];

/** Records older than this are deleted. */
export function retentionStart(now: number): number {
  const limit = new Date(now);
  return limit.setMonth(limit.getMonth() - RETENTION_MONTHS);
}

export class Store implements SessionLog {
  #db: DatabaseSync;
  #defaults: Settings;
  #pruneTimer: NodeJS.Timeout;

  /** `path` may be `:memory:`. `defaults` apply until settings are saved. */
  constructor(path: string, defaults: Settings, now: number = Date.now()) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path, { timeout: BUSY_TIMEOUT_MS });
    this.#db.exec(SCHEMA);
    this.#defaults = defaults;
    this.prune(now);
    this.#pruneTimer = setInterval(() => this.#dailyPrune(), PRUNE_EVERY_MS).unref();
  }

  settings(): Settings {
    const row = this.#db.prepare('SELECT json FROM settings WHERE id = 1').get();
    return { ...this.#defaults, ...(row ? (JSON.parse(row.json as string) as Partial<Settings>) : {}) };
  }

  saveSettings(settings: Settings): void {
    this.#db.prepare('INSERT OR REPLACE INTO settings (id, json) VALUES (1, ?)').run(JSON.stringify(settings));
  }

  /** First start only: what the environment gave, kept from then on. */
  seedSettings(seed: Partial<Settings>): void {
    if (Object.keys(seed).length === 0) return;
    this.#db.prepare('INSERT OR IGNORE INTO settings (id, json) VALUES (1, ?)').run(JSON.stringify(seed));
  }

  /** The data source and the system settings: a row each, apart from `Settings`. */
  readConfig<T>(name: 'source' | 'system'): T | null {
    const row = this.#db.prepare('SELECT json FROM config WHERE name = ?').get(name);
    return row ? (JSON.parse(row.json as string) as T) : null;
  }

  writeConfig(name: 'source' | 'system', value: object): void {
    this.#db.prepare('INSERT OR REPLACE INTO config (name, json) VALUES (?, ?)').run(name, JSON.stringify(value));
  }

  addSample(sample: Sample): void {
    this.#db.prepare('INSERT OR REPLACE INTO samples VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(...sampleValues(sample));
  }

  /**
   * Adds, in one transaction, the quarter hours (each starting on the quarter) that have nothing
   * recorded yet: samples at other seconds would count the energy twice. Returns the rows added.
   */
  importQuarters(quarters: Sample[][]): number {
    const taken = this.#db.prepare('SELECT 1 FROM samples WHERE at >= ? AND at < ? LIMIT 1');
    const insert = this.#db.prepare('INSERT OR IGNORE INTO samples VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    let added = 0;
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      for (const samples of quarters) {
        const from = toSeconds(samples[0].at);
        if (taken.get(from, from + QUARTER_S)) continue;
        for (const sample of samples) added += Number(insert.run(...sampleValues(sample)).changes);
      }
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
    return added;
  }

  /** 15-minute averages of the samples in `[from, to)`, oldest first. */
  quarterHours(from: number, to: number): Quarter[] {
    const rows = this.#db.prepare(SELECT_QUARTERS).all(toSeconds(from), toSeconds(to));
    return rows as unknown as Quarter[];
  }

  /** Samples in `[from, to)`, oldest first. */
  samples(from: number, to: number): Sample[] {
    return Array.from(this.#iterateSamples(from, to), (row) => ({ ...row }));
  }

  history(days: number, now: number): HistoryBucket[] {
    return historyBuckets(this.#iterateSamples(rangeStart(days, now), now + 1000), days <= 2);
  }

  /** Sessions still open or ended within the last `days` days, newest first. */
  sessions(days: number, now: number): Session[] {
    const rows = this.#db
      .prepare(
        `SELECT id, started_at AS start, ended_at AS end, meter_start_wh AS meterStart, meter_stop_wh AS meterStop
         FROM sessions WHERE ended_at IS NULL OR ended_at >= ? ORDER BY started_at DESC, id DESC`,
      )
      .all(rangeStart(days, now)) as unknown as SessionRow[];
    return rows.map((row) => this.#toSession(row));
  }

  /** A new transaction closes any the charger never stopped: there is only one connector. */
  start(at: number, meterWh: number): number {
    this.#db
      .prepare('UPDATE sessions SET ended_at = MAX(started_at, ?), meter_stop_wh = MAX(meter_start_wh, ?) WHERE ended_at IS NULL')
      .run(at, meterWh);
    const inserted = this.#db.prepare('INSERT INTO sessions (started_at, meter_start_wh) VALUES (?, ?)').run(at, meterWh);
    return Number(inserted.lastInsertRowid);
  }

  /** A stop older than the session is someone else's: a replayed one whose id happens to match. */
  stop(transactionId: number, at: number, meterWh: number): void {
    const { changes } = this.#db
      .prepare('UPDATE sessions SET ended_at = ?, meter_stop_wh = ? WHERE id = ? AND started_at <= ?')
      .run(at, meterWh, transactionId, at);
    if (changes === 0) console.warn(`stop for unknown transaction ${transactionId}`);
  }

  /** Deletes samples and finished sessions older than the retention period. */
  prune(now: number): void {
    const limit = retentionStart(now);
    this.#db.prepare('DELETE FROM samples WHERE at < ?').run(toSeconds(limit));
    this.#db.prepare('DELETE FROM sessions WHERE ended_at < ?').run(limit);
  }

  /** A locked database or a full disk must not take the process down; tomorrow tries again. */
  #dailyPrune(): void {
    try {
      this.prune(Date.now());
    } catch (error) {
      console.error('could not delete old records', error);
    }
  }

  close(): void {
    clearInterval(this.#pruneTimer);
    this.#db.close();
  }

  #iterateSamples(from: number, to: number): Iterable<Sample> {
    const rows = this.#db.prepare(SELECT_SAMPLES).iterate(toSeconds(from), toSeconds(to));
    return rows as unknown as Iterable<Sample>;
  }

  /** Energy comes from the charger's meter; an open session only has samples so far. */
  #toSession({ id, start, end, meterStart, meterStop }: SessionRow): Session {
    let carW = 0;
    let solarW = 0;
    for (const sample of this.#iterateSamples(start, end ?? Number.MAX_SAFE_INTEGER)) {
      carW += sample.carW;
      solarW += carSolarW(sample);
    }
    const kwh = meterStop === null ? toKwh(carW) : Math.max(0, meterStop - meterStart) / 1000;
    return { id, start, end, kwh, solarPct: carW > 0 ? Math.round((100 * solarW) / carW) : 0 };
  }
}
