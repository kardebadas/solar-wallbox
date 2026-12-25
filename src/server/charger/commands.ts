/** The parts of an ocpp-rpc server-side client that are used here. */
export interface Peer {
  readonly identity: string;
  call(method: string, params: object): Promise<unknown>;
  handle(method: string, handler: (call: { params: unknown }) => Promise<object>): void;
  close(options: { force: boolean }): Promise<unknown>;
  once(event: 'close', listener: () => void): void;
  on(event: 'strictValidationFailure', listener: (failure: { method: string; error: Error }) => void): void;
}

export const CONNECTOR = 1;

const ACCEPTED = new Set(['Accepted', 'RebootRequired']);

/** Sends one command; false when the charger refuses it or does not answer. */
export async function command(peer: Peer, method: string, params: object): Promise<boolean> {
  try {
    const { status } = (await peer.call(method, params)) as { status: string };
    if (ACCEPTED.has(status)) return true;
    console.warn(`ocpp: ${method} answered ${status}`, params);
  } catch (error) {
    console.warn(`ocpp: ${method} failed: ${(error as Error).message}`, params);
  }
  return false;
}

export function chargingProfile(amps: number): object {
  return {
    connectorId: CONNECTOR,
    csChargingProfiles: {
      chargingProfileId: 1,
      stackLevel: 0,
      chargingProfilePurpose: 'TxDefaultProfile',
      chargingProfileKind: 'Absolute',
      chargingSchedule: {
        // In the past, so it applies at once even if the charger's clock is a little behind.
        startSchedule: new Date(Date.now() - 60_000).toISOString(),
        chargingRateUnit: 'A',
        chargingSchedulePeriod: [{ startPeriod: 0, limit: amps }],
      },
    },
  };
}

const BASIC = 'Power.Active.Import,Energy.Active.Import.Register';
const sampled = (value: string): object => ({ key: 'MeterValuesSampledData', value });

/** What to ask of the charger on every connection; `fallback` is sent when it refuses `params`. */
export const SETUP: [method: string, params: object, fallback?: object][] = [
  // One unknown measurand refuses the whole list, and without power the current never rises.
  ['ChangeConfiguration', sampled(`${BASIC},Current.Import`), sampled(BASIC)],
  ['ChangeConfiguration', { key: 'MeterValueSampleInterval', value: '10' }],
  ['TriggerMessage', { requestedMessage: 'StatusNotification', connectorId: CONNECTOR }],
  ['TriggerMessage', { requestedMessage: 'MeterValues', connectorId: CONNECTOR }],
];
