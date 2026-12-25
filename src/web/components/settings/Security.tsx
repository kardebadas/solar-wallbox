import { useState, type FormEvent } from 'react';
import type { SystemView } from '../../../shared/system.ts';
import { getSystem, saveSystem } from '../../api.ts';
import { useAction } from '../../hooks.ts';
import { Check, Field, Loaded, SaveBar } from './parts.tsx';
import { parseHosts, passwordPatch } from './systemModel.ts';

const input = (form: HTMLFormElement, name: string) => form.elements.namedItem(name) as HTMLInputElement;

/** Typed twice: a typing mistake would lock the user out. */
function samePasswords(form: HTMLFormElement): boolean {
  const again = input(form, 'again');
  if (again.disabled || again.value === input(form, 'password').value) return true;
  again.setCustomValidity('The two passwords are not the same.');
  again.reportValidity();
  return false;
}

function Password({ hasPassword }: { hasPassword: boolean }) {
  const [remove, setRemove] = useState(false);
  return (
    <fieldset>
      <legend>Password</legend>
      <p className="muted">
        {hasPassword
          ? 'A password protects this app. Leave the boxes empty to keep it.'
          : 'No password: anyone on your network can open this app and control the charger.'}
        {' '}The browser asks for it; any user name will do.
      </p>
      <Field label={hasPassword ? 'New password' : 'Password'}>
        <input type="password" name="password" autoComplete="new-password" disabled={remove} />
      </Field>
      <Field label="Type it again">
        <input type="password" name="again" autoComplete="new-password" disabled={remove} />
      </Field>
      {hasPassword && <Check label="Remove the password" checked={remove} onChange={setRemove} />}
      <input type="hidden" name="remove" value={remove ? 'yes' : ''} />
    </fieldset>
  );
}

function HostNames({ hosts }: { hosts: string[] }) {
  return (
    <fieldset>
      <legend>Names that open this app</legend>
      <p className="muted">
        Only needed if you use a name of your own, for example to reach the app through the internet.
        Addresses made of numbers, “localhost” and names ending in .local or .lan always work. You are
        using <b>{location.hostname}</b>.
      </p>
      <Field label="Allowed host names" hint="One per line, without http:// or a port, for example solar.example.com.">
        <textarea name="hosts" rows={3} defaultValue={hosts.join('\n')} autoCapitalize="none" spellCheck={false} />
      </Field>
    </fieldset>
  );
}

function Form({ system }: { system: SystemView }) {
  const [hasPassword, setHasPassword] = useState(system.hasPassword);
  // A save that worked starts the password boxes afresh.
  const [round, setRound] = useState(0);
  const { pending, saved, error, run, reset } = useAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!samePasswords(form)) return;
    const data = new FormData(form);
    const stored = await run(() => saveSystem({
      allowedHosts: parseHosts(String(data.get('hosts'))),
      ...passwordPatch(String(data.get('password') ?? ''), data.get('remove') === 'yes'),
    }));
    if (!stored) return;
    setHasPassword(stored.hasPassword);
    setRound(round + 1);
    input(form, 'hosts').value = stored.allowedHosts.join('\n');
  }

  return (
    <form
      className="card"
      onSubmit={(event) => void submit(event)}
      onInput={(event) => { input(event.currentTarget, 'again').setCustomValidity(''); reset(); }}
    >
      <Password key={round} hasPassword={hasPassword} />
      <HostNames hosts={system.allowedHosts} />
      <SaveBar pending={pending} saved={saved} error={error} />
    </form>
  );
}

export const Security = () => <Loaded load={getSystem}>{(system) => <Form system={system} />}</Loaded>;
