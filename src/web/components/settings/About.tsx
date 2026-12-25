import pkg from '../../../../package.json' with { type: 'json' };
import { FORECAST_PROVIDERS } from '../../../shared/forecast.ts';
import { PROVIDERS } from '../../providers.ts';
import { Card, Notice } from '../ui.tsx';

export function About() {
  return (
    <>
      <Card title={`Solar Wallbox ${pkg.version}`}>
        <p>Created by Bruno Tavares (<a href="https://thavas.org">thavas.org</a>).</p>
        <p>Contact: <a href="mailto:support@thavas.org">support@thavas.org</a></p>
        <p>Free software under the MIT licence.</p>
      </Card>
      <Card title="Why it exists">
        <p>
          The author’s evcc trial licence ran out, so he built a free and open alternative that anyone
          can use to charge their car with their own solar power.
        </p>
      </Card>
      <Card title="Tested with">
        <p>
          A Wallbox Pulsar Max charger and an NGEN solar system (STAR-H1-6.0-E hybrid inverter, solar
          panels and batteries). Other equipment can be connected through{' '}
          <a href="#settings/data-source">Settings → Data source</a>, but has not been tested.
        </p>
      </Card>
      <Card title="Weather data">
        {FORECAST_PROVIDERS.map((id) => <p key={id}><a href={PROVIDERS[id].link}>{PROVIDERS[id].credit}</a></p>)}
      </Card>
      <Notice tone="warning">This app controls a car charger. Use it at your own risk.</Notice>
    </>
  );
}
