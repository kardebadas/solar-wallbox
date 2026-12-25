import mqtt from 'mqtt';
import { METRICS, type SourceConfig } from '../../shared/source.ts';
import type { Feed, Known, StoredSource } from '../contracts.ts';
import { readValue, valueAt } from './values.ts';

export interface MeterMessage { topic: string; payload: string; retained: boolean; at: number }

/** Without a path the payload is the number itself. */
function payloadValue(payload: string, path: string): unknown {
  if (path === '') return payload;
  try {
    return valueAt(JSON.parse(payload), path);
  } catch {
    return undefined;   // not JSON: nothing to read, and the last value ages
  }
}

/** Folds one message into what is known. Retained messages can be hours old. */
export function receive(known: Known, message: MeterMessage, config: SourceConfig): Known {
  const { topic, payload, retained, at } = message;
  if (retained) return known;
  if (topic === config.statusTopic && payload === 'offline') return {};
  let next = known;
  for (const metric of METRICS) {
    const source = config.metrics[metric];
    if (source.topic !== topic) continue;
    const value = readValue(metric, payloadValue(payload, source.path), source);
    if (value !== null) next = { ...next, [metric]: { value, at } };
  }
  return next;
}

export function startMqttFeed(config: StoredSource): Feed {
  const { url, username, password, statusTopic, metrics } = config;
  const topics = [...METRICS.map((metric) => metrics[metric].topic), statusTopic].filter(Boolean);
  let known: Known = {};
  let failure: string | null = null;
  const failed = (message: string) => {
    failure = message;
    console.error(`mqtt: ${message}`);
  };
  const client = mqtt.connect(url, { ...(username && { username }), ...(password && { password }) });
  client.on('connect', () => {
    failure = null;
    client.subscribe([...new Set(topics)], (error) => {
      if (error) failed(`subscribing failed: ${error.message}`);
    });
  });
  client.on('error', (error) => failed(error.message));
  client.on('close', () => {
    known = {};   // whatever we miss while disconnected could have changed
  });
  client.on('message', (topic, payload, packet) => {
    known = receive(known, { topic, payload: payload.toString(), retained: packet.retain, at: Date.now() }, config);
  });
  return {
    known: () => known,
    failure: () => failure,
    settled: () => failure !== null,
    close: () => client.endAsync(),
  };
}
