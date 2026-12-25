import type { LiveState, Settings } from '../../shared/types.ts';
import { getSource } from '../api.ts';
import { formatTime } from '../format.ts';
import { useNow, useRequest } from '../hooks.ts';
import { meterStale } from '../summary.ts';
import { ChargerCard } from './ChargerCard.tsx';
import { EnergyFlow } from './EnergyFlow.tsx';
import { OutlookCards, SetupPrompt } from './OutlookCards.tsx';
import { Notice } from './ui.tsx';
import { WeatherCard } from './WeatherCard.tsx';

/** No readings at all: on a new installation because nothing says where to get them. */
function NoReadings() {
  const { data } = useRequest(getSource, getSource);
  if (data?.type !== 'none') return <Notice tone="warning">No data from the inverter and the meter.</Notice>;
  return (
    <Notice tone="warning">
      The app does not know where to read your inverter yet. <a href="#settings/data-source">Set up the data source</a>
    </Notice>
  );
}

function MeterWarning({ state }: { state: LiveState }) {
  const { meter } = state;
  if (!meter) return <NoReadings />;
  if (!meterStale(state)) return null;
  return <Notice tone="warning">Inverter readings stopped at {formatTime(meter.at)}.</Notice>;
}

export function Now({ state, onSettings }: {
  state: LiveState; onSettings: (settings: Settings) => void;
}) {
  const now = useNow(60_000);
  return (
    <>
      <MeterWarning state={state} />
      {state.charger.status === 'offline' && (
        <Notice tone="warning">The wallbox is not connected to the server. Check its OCPP address and the network.</Notice>
      )}
      <SetupPrompt settings={state.settings} />
      <div className="columns">
        <div>
          <EnergyFlow state={state} />
        </div>
        <div>
          <ChargerCard state={state} onSettings={onSettings} />
          <OutlookCards settings={state.settings} noSoc={state.meter?.noSoc} />
          <WeatherCard weather={state.weather} now={now} />
        </div>
      </div>
    </>
  );
}
