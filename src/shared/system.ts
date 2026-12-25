export interface SystemView {
  timezone: string;       // IANA name, e.g. "Europe/London"
  stationId: string;      // '' = accept any charger
  idTag: string;          // at most 20 characters
  allowedHosts: string[]; // Host names accepted besides IPs, localhost, *.local, *.lan
  hasPassword: boolean;
}
export interface SystemInput {
  timezone: string; stationId: string; idTag: string; allowedHosts: string[];
  password?: string;      // absent = keep, '' = remove
}
