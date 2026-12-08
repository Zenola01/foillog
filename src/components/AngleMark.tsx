/**
 * An angle from the wind, drawn small: the wind coming in from the top, the course on both tacks as a
 * V from the centre, and an arc from the wind to one side. 45° is a narrow V pointing up into the wind,
 * 140° a wide one opening downwind.
 */
export function AngleMark({ angle, size = 48, className }: { angle: number; size?: number; className?: string }) {
  const c = size / 2
  const r = c - 2
  const a = (Math.min(180, Math.max(0, angle)) * Math.PI) / 180
  const at = (side: 1 | -1, rr: number) => `${(c + side * rr * Math.sin(a)).toFixed(2)} ${(c - rr * Math.cos(a)).toFixed(2)}`
  const arc = r * 0.42
  return (
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true" className={className}>
      <circle cx={c} cy={c} r={r} fill="none" stroke="var(--grid)" strokeWidth={1.5} />
      <path
        d={`M${c} ${c - r + 1}V${c - r + 9}M${c - 3.2} ${c - r + 5.6}L${c} ${c - r + 9.2}L${c + 3.2} ${c - r + 5.6}`}
        fill="none"
        stroke="var(--ink-2)"
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d={`M${c} ${c - arc}A${arc} ${arc} 0 0 1 ${at(1, arc)}`} fill="none" stroke="var(--ink-2)" strokeWidth={1.2} />
      <path d={`M${at(-1, r - 1)}L${c} ${c}L${at(1, r - 1)}`} fill="none" stroke="var(--accent-text)" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={c} cy={c} r={2.2} fill="var(--ink)" />
    </svg>
  )
}
