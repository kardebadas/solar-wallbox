const LOW_SOC = 20;

/** The house battery, filled to its charge; a bolt pulses while it charges. */
export function BatteryArt({ soc, charging }: { soc: number | null; charging: boolean }) {
  return (
    <g className={soc !== null && soc < LOW_SOC ? 'battery-art low' : 'battery-art'}>
      <path className="solid" d="M-8-32H8V-26H-8Z" />
      <rect className={soc === null ? 'stroke tint unknown' : 'stroke tint'} x="-20" y="-27" width="40" height="59" rx="8" />
      <rect className="level" x="-15" y="-22" width="30" height="49" rx="4" style={{ transform: `scaleY(${(soc ?? 0) / 100})` }} />
      <path className="ticks" d="M-15-10H-8M-15 2H-8M-15 15H-8" />
      {charging && <path className="bolt" d="M4-13L-9 5H-1L-4 18 9 0H1Z" />}
    </g>
  );
}
