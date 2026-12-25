import type { CarLook } from './model.ts';

const BODY = 'M-22 23V12Q-21 7-13 6L-1-9Q2-13 8-13H27Q33-13 37-8L46 4Q54 6 54 12V23Z';
const GLASS = 'M-6 5L3-7Q5-9 8-9H15V5ZM20-9H27Q31-9 34-6L41 5H20Z';

function Wallbox() {
  return (
    <g>
      <path className="stroke" d="M-43 8V31M-52 31H-34" />
      <rect className="stroke tint" x="-54" y="-24" width="22" height="32" rx="6" />
      <circle className="led" cx="-43" cy="-14" r="3.5" />
      <path className="stroke" d="M-48-3H-38" />
    </g>
  );
}

/** Plugged in, the cable reaches the car; otherwise it hangs coiled on the wallbox. */
function Cable({ plugged }: { plugged: boolean }) {
  if (!plugged) return <path className="cable" d="M-43 8C-32 10-30 24-38 24S-46 14-37 12" />;
  return (
    <>
      <path className="cable" d="M-43 8C-43 31-27 28-21 13" />
      <path className="current" d="M-43 8C-43 31-27 28-21 13" />
      <circle className="port" cx="-20" cy="13" r="3" />
    </>
  );
}

function Vehicle() {
  return (
    <g className="vehicle">
      <path className="stroke tint" d={BODY} />
      <path className="glass" d={GLASS} />
      {[-7, 39].map((x) => <circle key={x} className="wheel" cx={x} cy="24" r="7" />)}
    </g>
  );
}

/** Small round sign above the car: paused, fault or no link. */
function Badge({ look }: { look: CarLook }) {
  const signs: Partial<Record<CarLook, string>> = {
    paused: 'M-3-5V5M3-5V5',
    fault: 'M0-6V1M0 5V5.5',
    offline: 'M-5-5L5 5M5-5L-5 5',
  };
  if (!signs[look]) return null;
  return (
    <g className="badge" transform="translate(16 -26)">
      <circle r="9" />
      <path d={signs[look]} />
    </g>
  );
}

export function CarArt({ look }: { look: CarLook }) {
  const plugged = look === 'charging' || look === 'plugged' || look === 'paused';
  return (
    <g className={`car-art ${look}`}>
      <ellipse className="halo glow" cx="16" cy="8" rx="46" ry="30" />
      <Wallbox />
      <Vehicle />
      <Cable plugged={plugged} />
      <Badge look={look} />
    </g>
  );
}
