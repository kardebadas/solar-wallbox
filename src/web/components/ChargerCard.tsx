import { inGridWindow } from '../../shared/time.ts';
import type { LiveState, Mode, Settings } from '../../shared/types.ts';
import {
  explainDecision, explainSurplus, formatAmps, formatEnergy, formatPower, gridWindow, MODES, STATUS_LABEL,
} from '../format.ts';
import { useSave, useSurplus } from '../hooks.ts';
import { Card, Choices, Notice, Stats } from './ui.tsx';

const OPTIONS = (['off', 'solar', 'fast'] satisfies Mode[]).map((mode): [Mode, string] => [mode, MODES[mode].label]);

/** The grid window, which only Smart mode uses. */
function WindowLine({ settings, at }: { settings: Settings; at: number }) {
  const window = gridWindow(settings);
  if (settings.mode !== 'solar' || !window) return null;
  return (
    <p className={`window${inGridWindow(settings, at) ? ' active' : ''}`}>
      Grid window {window} at {formatAmps(settings.gridWindowA)}
      {inGridWindow(settings, at) ? ' · on now' : ''}
    </p>
  );
}

/** The hours Smart mode learned, or why it is following the live surplus. */
function SurplusLine({ settings }: { settings: Settings }) {
  const { data, error } = useSurplus(settings);
  if (settings.mode !== 'solar') return null;
  if (error) return <Notice tone="error">Could not read the surplus hours: {error}</Notice>;
  return data ? <p className="window">{explainSurplus(data.window)}</p> : null;
}

export function ChargerCard({ state, onSettings }: {
  state: LiveState; onSettings: (settings: Settings) => void;
}) {
  const { settings, charger, decision } = state;
  const { pending, error, save } = useSave(onSettings);
  return (
    <Card title="Charger">
      <p className={`status ${charger.status}`}>{STATUS_LABEL[charger.status]}</p>
      <Choices
        label="Charging mode"
        options={OPTIONS}
        value={settings.mode}
        disabled={pending}
        onPick={(mode) => void save({ mode })}
      />
      <p className="mode-info">{MODES[settings.mode].explain(settings)}</p>
      <SurplusLine settings={settings} />
      <WindowLine settings={settings} at={state.at} />
      <p className="muted" aria-live="polite">{pending ? 'Confirming with the server…' : ''}</p>
      {error && <Notice tone="error">Could not change the mode: {error}</Notice>}
      <p className="reason">{explainDecision(decision, settings)}</p>
      <Stats
        items={[
          [charger.powerEstimated ? 'Power (estimated)' : 'Power', formatPower(charger.powerW)],
          ['Current', charger.powerEstimated ? '—' : formatAmps(charger.currentA)],
          ['Limit sent', formatAmps(charger.offeredA)],
          ['This session', formatEnergy(charger.sessionWh / 1000)],
        ]}
      />
    </Card>
  );
}
