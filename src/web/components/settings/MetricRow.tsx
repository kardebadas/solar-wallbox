import type { Metric, MetricSource } from '../../../shared/source.ts';
import { Check, Field } from './parts.tsx';
import { METRIC_INFO } from './sourceModel.ts';

interface Row { type: 'mqtt' | 'http'; metric: Metric; value: MetricSource; onChange: (value: MetricSource) => void; }

/** Where one value is found: the topic or the place in the data, and how to read it. */
export function MetricRow({ type, metric, value, onChange }: Row) {
  const { label, hint, required } = METRIC_INFO[metric];
  const text = (key: 'topic' | 'path', name: string, placeholder: string, needed?: boolean) => (
    <Field label={name}>
      <input
        value={value[key]}
        placeholder={placeholder}
        required={needed}
        autoCapitalize="none"
        spellCheck={false}
        onChange={(event) => onChange({ ...value, [key]: event.target.value.trim() })}
      />
    </Field>
  );
  return (
    <fieldset>
      <legend>{label}{required ? '' : ' (optional)'}</legend>
      <small className="muted">{hint}</small>
      <div className="metric">
        {type === 'mqtt' && text('topic', 'Topic', 'home/solar/power', required)}
        {type === 'mqtt'
          ? text('path', 'Field in the message', 'empty: just a number')
          : text('path', 'Place in the response', 'data.pv.power', required)}
        <Field label="Multiply by">
          <input
            type="number"
            step="any"
            required
            value={Number.isNaN(value.scale) ? '' : value.scale}
            onChange={(event) => onChange({ ...value, scale: event.target.valueAsNumber })}
          />
        </Field>
        <Check label="Flip sign" checked={value.invert} onChange={(invert) => onChange({ ...value, invert })} />
      </div>
    </fieldset>
  );
}
