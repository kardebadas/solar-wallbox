import type { FormEvent } from 'react';
import type { SystemView } from '../../../shared/system.ts';
import type { ChargerStatus } from '../../../shared/types.ts';
import { getInfo, getSystem, saveSystem } from '../../api.ts';
import { useAction, useRequest } from '../../hooks.ts';
import { Card, Notice } from '../ui.tsx';
import { Field, Loaded, SaveBar } from './parts.tsx';

/** What to type into the wallbox, and whether it has arrived. */
function Connection({ status }: { status: ChargerStatus }) {
  const { data, error } = useRequest(getInfo, status);
  const connected = status !== 'offline';
  return (
    <Card title="Connect the wallbox">
      <p>In the wallbox app or settings page, look for “OCPP” and type this address:</p>
      {error && <Notice tone="error">Could not read the address: {error}</Notice>}
      {data && <p><code className="address">{`ws://${location.hostname}:${data.ocppPort}/`}</code></p>}
      <p className="muted">
        The wallbox is on your home network: if you opened this page through the internet, use the
        server’s local address instead.
      </p>
      <p className={`status ${connected ? 'charging' : 'offline'}`}>
        {connected ? 'Wallbox connected' : 'No wallbox connected'}
      </p>
      {connected && data?.stationId && <p className="muted">Its station ID is <b>{data.stationId}</b>.</p>}
    </Card>
  );
}

function Form({ system }: { system: SystemView }) {
  const { pending, saved, error, run, reset } = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(() => saveSystem({
      stationId: String(data.get('stationId')).trim(),
      idTag: String(data.get('idTag')).trim(),
    }));
  }

  return (
    <form className="card" onSubmit={submit} onInput={reset}>
      <Field label="Station ID" hint="Leave empty to accept any charger. Fill it in to accept only yours.">
        <input name="stationId" defaultValue={system.stationId} autoCapitalize="none" spellCheck={false} />
      </Field>
      <Field label="ID tag" hint="The name the app gives when it starts a charge. Keep it unless your wallbox expects another.">
        <input name="idTag" required maxLength={20} defaultValue={system.idTag} autoCapitalize="none" spellCheck={false} />
      </Field>
      <SaveBar pending={pending} saved={saved} error={error} />
    </form>
  );
}

export function Charger({ status }: { status: ChargerStatus }) {
  return (
    <>
      <Connection status={status} />
      <Loaded load={getSystem}>{(system) => <Form system={system} />}</Loaded>
    </>
  );
}
