import { useState, type FormEvent } from 'react';
import { METRICS, type SourceInput, type SourceTest, type SourceView } from '../../../shared/source.ts';
import { getSource, putSource, testSource } from '../../api.ts';
import { useAction } from '../../hooks.ts';
import { Notice } from '../ui.tsx';
import { Address, Kind, type Stored } from './Connection.tsx';
import { MetricRow } from './MetricRow.tsx';
import { Loaded, SaveBar } from './parts.tsx';
import { isMapped, METRIC_INFO, readingText, sameLogin, toInput } from './sourceModel.ts';

function Fields({ draft, change, stored }: {
  draft: SourceInput; change: (patch: Partial<SourceInput>) => void; stored: Stored;
}) {
  const { type, metrics } = draft;
  if (type === 'none') return <Kind draft={draft} change={change} />;
  return (
    <>
      <Kind draft={draft} change={change} />
      <Address draft={draft} change={change} stored={stored} />
      {METRICS.map((metric) => (
        <MetricRow
          key={metric}
          type={type}
          metric={metric}
          value={metrics[metric]}
          onChange={(value) => change({ metrics: { ...metrics, [metric]: value } })}
        />
      ))}
    </>
  );
}

function Results({ tested: { values, error }, draft }: { tested: SourceTest; draft: SourceInput }) {
  return (
    <div role="status">
      {error && <Notice tone="error">The test failed: {error}</Notice>}
      <dl className="rows">
        {METRICS.map((metric) => (
          <div key={metric}>
            <dt>{METRIC_INFO[metric].label}</dt>
            <dd>{isMapped(draft, metric) ? readingText(metric, values[metric]) : 'not used'}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function storedPassword(view: SourceView, draft: SourceInput): Stored {
  if (!view.hasPassword) return 'none';
  return sameLogin(view, draft) ? 'kept' : 'retype';
}

/** The draft being edited, and the two things that can be done with it. */
function useSource(source: SourceView) {
  const [view, setView] = useState(source);
  const [draft, setDraft] = useState(() => toInput(source));
  const [tested, setTested] = useState<SourceTest | null>(null);
  const saving = useAction();
  const testing = useAction();

  const change = (patch: Partial<SourceInput>) => {
    setDraft((old) => ({ ...old, ...patch }));
    setTested(null);
    saving.reset();
    testing.reset();
  };
  async function save() {
    const stored = await saving.run(() => putSource(draft));
    if (!stored) return;
    setView(stored);
    setDraft(toInput(stored));
  }
  async function test() {
    setTested(null);
    setTested(await testing.run(() => testSource(draft)));
  }
  return { view, draft, tested, saving, testing, change, save, test };
}

function Form({ source }: { source: SourceView }) {
  const { view, draft, tested, saving, testing, change, save, test } = useSource(source);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void save();
  };
  return (
    <form className="card" onSubmit={submit}>
      {/* Locked while testing, so the result always belongs to what is on screen. */}
      <fieldset className="inner" disabled={testing.pending}>
        <Fields draft={draft} change={change} stored={storedPassword(view, draft)} />
      </fieldset>
      <SaveBar pending={saving.pending} saved={saving.saved} error={saving.error}>
        {draft.type !== 'none' && (
          <button type="button" disabled={testing.pending} onClick={(e) => e.currentTarget.form!.reportValidity() && void test()}>
            {testing.pending ? 'Reading, up to 15 seconds…' : 'Test'}
          </button>
        )}
      </SaveBar>
      {testing.error && <Notice tone="error">Could not test: {testing.error}</Notice>}
      {tested && <Results tested={tested} draft={draft} />}
    </form>
  );
}

export const DataSource = () => <Loaded load={getSource}>{(source) => <Form source={source} />}</Loaded>;
