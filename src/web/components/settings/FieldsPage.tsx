import type { FormEvent } from 'react';
import type { Settings } from '../../../shared/types.ts';
import { useSave } from '../../hooks.ts';
import { checkCurrents, clearCurrentsCheck, readSettings, SettingFields, type FieldName } from '../fields.tsx';
import { GridWindow, showGridWindow } from '../GridWindow.tsx';
import { SaveBar } from './parts.tsx';
import { readGridWindow } from './systemModel.ts';

/** Brings the inputs to what the server stored (it may round or clamp). */
export function showSettings(form: HTMLFormElement, settings: Settings, names: FieldName[]): void {
  for (const name of names) {
    const input = form.elements.namedItem(name) as HTMLInputElement | null;
    if (input) input.value = String(settings[name]);
  }
}

/** A category made of numeric settings, with the grid charging window where asked. */
export function FieldsPage({ names, gridWindow, settings, onSettings }: {
  names: FieldName[]; gridWindow?: boolean; settings: Settings; onSettings: (settings: Settings) => void;
}) {
  const { pending, saved, error, save, reset } = useSave(onSettings);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!checkCurrents(form, settings)) return;
    const data = new FormData(form);
    const confirmed = await save({ ...readSettings(data, names), ...(gridWindow ? readGridWindow(data) : {}) });
    if (!confirmed) return;
    showSettings(form, confirmed, names);
    if (gridWindow) showGridWindow(form, confirmed);
  }

  return (
    <form
      className="card"
      onSubmit={(event) => void submit(event)}
      onInput={(event) => { clearCurrentsCheck(event); reset(); }}
    >
      <fieldset><SettingFields names={names} values={settings} /></fieldset>
      {gridWindow && <GridWindow settings={settings} />}
      <SaveBar pending={pending} saved={saved} error={error} />
    </form>
  );
}
