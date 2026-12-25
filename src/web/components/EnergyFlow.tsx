import type { ReactNode } from 'react';
import type { LiveState } from '../../shared/types.ts';
import type { Color } from './Chart.tsx';
import { BatteryArt } from './flow/Battery.tsx';
import { CarArt } from './flow/Car.tsx';
import { Line } from './flow/Line.tsx';
import { describe, IDLE_W, power, scene, share, type Curve, type FlowNode, type Point, type Scene } from './flow/model.ts';
import { GridArt, HouseArt, Hub } from './flow/Site.tsx';
import { SolarArt } from './flow/Solar.tsx';
import { Card } from './ui.tsx';
import './flow/flow.css';

interface Place {
  art: Point;                // centre of the drawing
  textY: number;             // baseline of the label, centred under or over the drawing
  curve: Curve;              // from the node to the inverter
}

const LAYOUT: Record<Color, Place> = {
  solar: { art: [170, 74], textY: 14, curve: [[170, 106], [170, 130], [170, 150], [170, 178]] },
  grid: { art: [52, 130], textY: 178, curve: [[82, 138], [125, 138], [130, 178], [170, 178]] },
  house: { art: [288, 130], textY: 178, curve: [[256, 138], [215, 138], [210, 178], [170, 178]] },
  battery: { art: [92, 266], textY: 314, curve: [[114, 252], [150, 250], [170, 230], [170, 178]] },
  car: { art: [248, 266], textY: 314, curve: [[205, 240], [205, 212], [170, 214], [170, 178]] },
};
const IDS = Object.keys(LAYOUT) as Color[];

function drawings({ nodes, sky, soc, car }: Scene): Record<Color, ReactNode> {
  return {
    solar: <SolarArt sky={sky} strength={share(nodes.solar.watts)} />,
    grid: <GridArt />,
    house: <HouseArt strength={share(nodes.house.watts, 0, 3000)} />,
    battery: <BatteryArt soc={soc} charging={(nodes.battery.watts ?? 0) <= -IDLE_W} />,
    car: <CarArt look={car} />,
  };
}

/** One drawing with its name, value and direction. */
function Node({ node: { id, label, note, watts }, place: { art: [x, y], textY }, children }: {
  node: FlowNode; place: Place; children: ReactNode;
}) {
  const live = watts !== null && Math.abs(watts) >= IDLE_W;
  return (
    <g className={`node c-${id}${live ? ' live' : ''}`}>
      <g transform={`translate(${x} ${y})`}>{children}</g>
      <text x={x} y={textY} className="node-label">{label}</text>
      <text x={x} y={textY + 21} className="node-value">{power(watts)}</text>
      <text x={x} y={textY + 36} className="node-label">{note}</text>
    </g>
  );
}

export function EnergyFlow({ state }: { state: LiveState }) {
  const view = scene(state);
  const art = drawings(view);
  return (
    <Card title="Energy now" className="flow-card">
      <svg viewBox="0 0 340 356" role="img" aria-label={describe(view)} className={view.stale ? 'stale' : undefined}>
        {IDS.map((id) => <Line key={id} node={view.nodes[id]} curve={LAYOUT[id].curve} />)}
        <Hub />
        {IDS.map((id) => <Node key={id} node={view.nodes[id]} place={LAYOUT[id]}>{art[id]}</Node>)}
      </svg>
    </Card>
  );
}
