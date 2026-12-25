import { useState, type FormEvent } from 'react';
import { FORECAST_PROVIDERS, type ForecastProvider } from '../../../shared/forecast.ts';
import type { Settings } from '../../../shared/types.ts';
import { getForecastStatus } from '../../api.ts';
import { formatTime } from '../../format.ts';
import { useNow, useRequest, useSave } from '../../hooks.ts';
import { PROVIDERS } from '../../providers.ts';
import { Card, Notice } from '../ui.tsx';
import { Field, SaveBar } from './parts.tsx';

/** How the last request went, read every few seconds: a new choice is fetched right after saving. */
function LastFetch() {
  const { data, error } = useRequest(getForecastStatus, useNow(3000));
  if (error) return <Notice tone="error">Could not read the state of the forecast: {error}</Notice>;
  if (!data) return null;
  return (
    <Card title="Last fetch">
      <p>
        {data.fetchedAt === null
          ? `No forecast from ${PROVIDERS[data.provider].name} yet.`
          : `Forecast from ${PROVIDERS[data.provider].name}, fetched at ${formatTime(data.fetchedAt)}.`}
      </p>
      {data.error && <Notice tone="warning">The last try failed: {data.error}</Notice>}
    </Card>
  );
}

function Choice({ id, chosen, onChoose }: {
  id: ForecastProvider; chosen: boolean; onChoose: (id: ForecastProvider) => void;
}) {
  return (
    <label className="switch">
      <input type="radio" name="provider" checked={chosen} onChange={() => onChoose(id)} />
      <span><b>{PROVIDERS[id].name}</b><small>{PROVIDERS[id].about}</small></span>
    </label>
  );
}

export function WeatherSource({ settings, onSettings }: {
  settings: Settings; onSettings: (settings: Settings) => void;
}) {
  const [provider, setProvider] = useState(settings.forecastProvider);
  const { pending, saved, error, save, reset } = useSave(onSettings);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const contact = String(new FormData(event.currentTarget).get('contact')).trim();
    void save({ forecastProvider: provider, forecastContact: contact });
  }

  return (
    <>
      <form className="card" onSubmit={submit} onInput={reset}>
        <fieldset>
          {FORECAST_PROVIDERS.map((id) => <Choice key={id} id={id} chosen={id === provider} onChoose={setProvider} />)}
        </fieldset>
        <Field label="Your contact" hint="Email address or website. Only MET Norway gets it, so they can reach you about your requests.">
          <input
            name="contact"
            maxLength={200}
            required={provider === 'met-norway'}
            defaultValue={settings.forecastContact}
            autoCapitalize="none"
            spellCheck={false}
          />
        </Field>
        <SaveBar pending={pending} saved={saved} error={error} />
      </form>
      <LastFetch />
    </>
  );
}
