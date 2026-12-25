import type { FormEvent } from 'react';
import type { SystemView } from '../../../shared/system.ts';
import type { Settings } from '../../../shared/types.ts';
import { getSystem, putSettings, saveSystem } from '../../api.ts';
import { useAction } from '../../hooks.ts';
import { readSettings, SettingFields, type FieldName } from '../fields.tsx';
import { showSettings } from './FieldsPage.tsx';
import { Field, Loaded, SaveBar } from './parts.tsx';
import { shownTimezone } from './systemModel.ts';

const PLACE: FieldName[] = ['latitude', 'longitude'];

function TimeZone({ stored }: { stored: string }) {
  const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const value = shownTimezone(stored, browser);
  const zones = [...new Set([value, ...Intl.supportedValuesOf('timeZone')])].sort();
  const hint = value === stored
    ? `Sets when a day starts and the clock times used. This device is in ${browser}.`
    : 'Taken from this device. Press Save to keep it.';
  return (
    <Field label="Time zone" hint={hint}>
      <select name="timezone" defaultValue={value}>
        {zones.map((zone) => <option key={zone}>{zone}</option>)}
      </select>
    </Field>
  );
}

function Form({ system, settings, onSettings }: {
  system: SystemView; settings: Settings; onSettings: (settings: Settings) => void;
}) {
  const { pending, saved, error, run, reset } = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      const stored = await putSettings(readSettings(data, PLACE));
      onSettings(stored);
      showSettings(form, stored, PLACE);
      await saveSystem({ timezone: String(data.get('timezone')) });
    });
  }

  return (
    <form className="card" onSubmit={submit} onInput={reset}>
      <SettingFields names={PLACE} values={settings} />
      <TimeZone stored={system.timezone} />
      <SaveBar pending={pending} saved={saved} error={error} />
    </form>
  );
}

export function Location(props: { settings: Settings; onSettings: (settings: Settings) => void }) {
  return <Loaded load={getSystem}>{(system) => <Form system={system} {...props} />}</Loaded>;
}
