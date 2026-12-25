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
