/** The fixed things: the grid pylon, the house and the inverter they all meet at. */

const WIRES: [x: number, y: number][] = [[-24, -17], [24, -17], [-18, -3], [18, -3]];

export function GridArt() {
  return (
    <g>
      <path className="tint" d="M-18 31L-5-25 0-32 5-25 18 31Z" />
      <path className="stroke" d="M-18 31L-5-25 0-32 5-25 18 31M-5-25H5M-14 13L11 1-9-9 7-19M14 13L-11 1 9-9-7-19" />
      <path className="stroke" d="M-24-21H24M-18-7H18M-28 31H28" />
      {WIRES.map(([x, y]) => <circle key={`${x},${y}`} className="solid insulator" cx={x} cy={y} r="2.5" />)}
    </g>
  );
}

/** Its windows light up with the consumption. */
export function HouseArt({ strength }: { strength: number }) {
  return (
    <g>
      <path className="stroke tint" d="M16-22V-31H24V-15" />
      <path className="stroke tint" d="M-30-4V31H30V-4L0-27Z" />
      <path className="roof" d="M-38 0L0-30 38 0" />
      <path className="stroke" d="M-6 31V14H6V31M-40 31H40" />
      {[-23, 11].map((x) => (
        <g key={x} transform={`translate(${x} 4)`}>
          <rect className="window" width="12" height="11" rx="1.5" style={{ fillOpacity: 0.2 + 0.8 * strength }} />
          <path className="mullion" d="M6 0V11M0 5.5H12" />
        </g>
      ))}
    </g>
  );
}

export function Hub() {
  return (
    <g className="hub" transform="translate(170 178)">
      <circle r="17" />
      <path d="M3-10L-6 2H0L-3 10 6-2H0Z" />
    </g>
  );
}
