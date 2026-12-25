import type { SourceInput } from '../../../shared/source.ts';
import { Choices } from '../ui.tsx';
import { Check, Field } from './parts.tsx';
import { applyPreset, PRESETS, type Preset } from './sourceModel.ts';

interface Props { draft: SourceInput; change: (patch: Partial<SourceInput>) => void; }

/** What the server holds: nothing, a password it will reuse, or one that must be typed again. */
export type Stored = 'none' | 'kept' | 'retype';

const TYPES: [SourceInput['type'], string][] = [['none', 'None'], ['mqtt', 'MQTT'], ['http', 'HTTP']];
const EXPLAIN: Record<SourceInput['type'], string> = {
  none: 'No source: the app has no readings from your inverter.',
  mqtt: 'MQTT: a bridge next to your inverter publishes the values to a message server (the broker).',
  http: 'HTTP: the app asks your inverter or meter for its data at a web address.',
};

export function Kind({ draft, change }: Props) {
  return (
    <fieldset>
      <Field label="Start from a preset" hint="Fills in the rows below. Nothing changes until you press Save.">
        <select value="" onChange={(event) => change(applyPreset(draft, event.target.value as Preset))}>
          <option value="" disabled>Choose…</option>
          {PRESETS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
      </Field>
      <Choices label="Connection type" options={TYPES} value={draft.type} onPick={(type) => change({ type })} />
      <p className="muted">{EXPLAIN[draft.type]}</p>
    </fieldset>
  );
}

/** The password is sent only when typed; '' removes the stored one. */
function Password({ draft, change, stored }: Props & { stored: Stored }) {
  const removing = draft.password === '';
  const hint = {
    none: draft.type === 'http' ? 'Without a user name it is sent as an access token.' : 'Leave empty if there is none.',
    kept: 'A password is stored. Leave empty to keep it.',
    retype: 'Type it again: the stored one is only used with the same type, address and user name.',
  }[stored];
  return (
    <>
      <Field label="Password" hint={hint}>
        <input
          type="password"
          autoComplete="new-password"
          disabled={removing}
          value={draft.password ?? ''}
          onChange={(event) => change({ password: event.target.value || undefined })}
        />
      </Field>
      {stored === 'kept' && (
        <Check label="Remove the stored password" checked={removing} onChange={(remove) => change({ password: remove ? '' : undefined })} />
      )}
    </>
  );
}

/** How often to ask (HTTP), or where the bridge says it is alive (MQTT). */
function Timing({ draft, change }: Props) {
  if (draft.type === 'mqtt') {
    return (
      <Field label="Status topic (optional)" hint="When it says “offline”, the app forgets the last readings.">
        <input
          value={draft.statusTopic}
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => change({ statusTopic: event.target.value.trim() })}
        />
      </Field>
    );
  }
  return (
    <Field label="Read every (seconds)" hint="From 2 to 60.">
      <input
        type="number"
        min={2}
        max={60}
        required
        value={Number.isNaN(draft.pollSeconds) ? '' : draft.pollSeconds}
        onChange={(event) => change({ pollSeconds: event.target.valueAsNumber })}
      />
    </Field>
  );
}

export function Address({ draft, change, stored }: Props & { stored: Stored }) {
  const mqtt = draft.type === 'mqtt';
  return (
    <fieldset>
      <legend>Address and login</legend>
      <Field label={mqtt ? 'Broker address' : 'Web address of the data'}>
        <input
          type="url"
          required
          value={draft.url}
          placeholder={mqtt ? 'mqtt://broker.local:1883' : 'http://inverter.local/status.json'}
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => change({ url: event.target.value.trim() })}
        />
      </Field>
      <Field label="User name" hint="Leave empty if there is none.">
        <input value={draft.username} autoComplete="off" autoCapitalize="none" onChange={(event) => change({ username: event.target.value })} />
      </Field>
      <Password draft={draft} change={change} stored={stored} />
      <Timing draft={draft} change={change} />
    </fieldset>
  );
}
