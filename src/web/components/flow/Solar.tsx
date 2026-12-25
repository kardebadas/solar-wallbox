import type { Sky } from './model.ts';

const PANEL = '-18,-6 46,-6 30,22 -34,22';
const RAYS = [0, 45, 90, 135, 180, 225, 270, 315];

function Sun({ strength }: { strength: number }) {
  return (
    <g transform="translate(-33 -17)">
      <circle className="halo" r="15" style={{ opacity: 0.15 + 0.35 * strength }} />
      <circle className="solid" r="8" />
      <g className="rays" style={{ opacity: 0.35 + 0.65 * strength }}>
        {RAYS.map((angle) => <path key={angle} className="stroke" d="M0-11.5V-15.5" transform={`rotate(${angle})`} />)}
      </g>
    </g>
  );
}

function Moon() {
  return (
    <g transform="translate(-33 -18)">
      <path className="moon" d="M3-10A10.5 10.5 0 1 0 10 6 8.5 8.5 0 0 1 3-10Z" />
      <circle className="moon" cx="18" cy="-8" r="1.4" />
      <circle className="moon" cx="-15" cy="6" r="1" />
    </g>
  );
}

/** Tilted panel under a sun or a moon; a glint crosses it while it produces. */
export function SolarArt({ sky, strength }: { sky: Sky; strength: number }) {
  return (
    <g className={`solar-art ${sky}`}>
      {sky === 'night' ? <Moon /> : <Sun strength={sky === 'producing' ? strength : 0} />}
      <path className="stroke" d="M-2 22V31M-18 31H16" />
      <clipPath id="panel-clip"><polygon points={PANEL} /></clipPath>
      <polygon className="panel" points={PANEL} />
      <path className="cells" d="M-23.3 3.3H40.6M-28.7 12.7H35.3M-2-6L-18 22M14-6L-2 22M30-6L14 22" />
      <g clipPath="url(#panel-clip)">
        {sky === 'producing' && <path className="glint" d="M-52-10H-40L-56 26H-68Z" />}
      </g>
      <polygon className="stroke" points={PANEL} />
    </g>
  );
}
