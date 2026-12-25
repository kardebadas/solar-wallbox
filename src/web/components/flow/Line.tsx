import { useEffect, useRef, type CSSProperties } from 'react';
import { along, IDLE_W, particles, type Curve, type FlowNode } from './model.ts';

/** Dash patterns on a path of length 120; together they space the dots 60, 30 then 15 apart. */
const LAYERS = [
  { dash: '1 59', phase: 0 },
  { dash: '1 59', phase: -30 },
  { dash: '1 29', phase: -15 },
];

/**
 * Changes the speed of the running CSS animations without moving them: a new
 * `animation-duration` would make every particle jump on each update.
 */
function usePlaybackRate(rate: number) {
  const ref = useRef<SVGGElement>(null);
  useEffect(() => {
    for (const animation of ref.current?.getAnimations({ subtree: true }) ?? []) animation.updatePlaybackRate(rate);
  }, [rate]);
  return ref;
}

/** The line between one node and the inverter, with power travelling along it. */
export function Line({ node: { id, watts }, curve }: { node: FlowNode; curve: Curve }) {
  const { active, rate, width, layers } = particles(watts);
  const path = along(curve, (watts ?? 0) <= -IDLE_W);
  const ref = usePlaybackRate(rate);
  return (
    <g ref={ref} className={`flow c-${id}${active ? '' : ' idle'}`}>
      <path className="track" d={path.d} />
      {LAYERS.map(({ dash, phase }, i) => (
        <path
          key={i}
          className="dots"
          d={path.d}
          pathLength={120}
          strokeDasharray={dash}
          style={{ '--phase': `${phase}px`, strokeWidth: width, opacity: layers[i] } as CSSProperties}
        />
      ))}
      {/* shown instead of the dots when motion is reduced */}
      <path className="chevron" d="M-4-6L4 0-4 6" transform={`translate(${path.x} ${path.y}) rotate(${path.angle})`} />
    </g>
  );
}
