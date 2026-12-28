import { useId, useRef, useState, type ReactNode } from 'react'
import { useSeen, useSlidingMarker } from '../lib/motion'
import { IconCheck } from './icons'

export const btnPrimary =
  'press inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-accent-btn px-5 py-2 font-display text-[17px] font-semibold text-on-accent hover:brightness-110 disabled:opacity-50'
export const btnSecondary =
  'press inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-surface-2 px-5 py-2 font-display text-[17px] font-semibold text-ink hover:bg-[var(--axis)] disabled:opacity-50'
export const btnGhost =
  'press inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full px-3 py-1.5 font-display text-[16px] font-semibold text-accent hover:bg-surface-2'
/** A round button with only an icon: say what it does with `aria-label`. */
export const btnIcon = 'press flex size-10 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-surface-2 hover:text-ink'
export const card = 'rounded-2xl bg-surface'
/**
 * Numbers side by side on one panel, like the zones of an instrument's display; the last row stretches
 * to fill it. Say how many fit across with `[--cols:2]`; inside a card, add `[--zone:var(--surface-2)]`.
 */
export const zones = 'flex flex-wrap gap-0.5 overflow-hidden rounded-2xl'
/** A small heading in the instrument's voice: «Bolina», «Gio 29 ott». */
export const instrumentLabel = 'font-display text-[15px] font-semibold text-ink-2 first-letter:uppercase'

/**
 * The title of a card, with what goes at the end of its line. `help` stays behind a «?»: how to read the
 * few drawings that do not explain themselves.
 */
export function CardTitle({ children, help, aside }: { children: ReactNode; help?: ReactNode; aside?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="card-title flex items-center gap-2">
          {children}
          {help && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={id}
              aria-label="Come si legge"
              onClick={() => setOpen((o) => !o)}
              className={`press relative flex size-6 shrink-0 items-center justify-center rounded-full text-[15px] leading-none before:absolute before:-inset-2.5 ${open ? 'bg-ink text-page' : 'bg-surface-2 text-ink-2 hover:text-ink'}`}
            >
              ?
            </button>
          )}
        </p>
        {aside}
      </div>
      {open && (
        <p id={id} className="mt-1.5 max-w-prose text-sm text-ink-2">
          {help}
        </p>
      )}
    </div>
  )
}

/** A value out of 100 as a row of segments lighting up when it comes into view. */
export function LedBar({
  value,
  mark,
  delay = 0,
  quiet = false,
  color,
  className = '',
}: {
  value: number
  mark?: number | null
  delay?: number
  /** Without the orange, which is for the scores and the shares. */
  quiet?: boolean
  /** Another colour, e.g. a rider's. */
  color?: string
  className?: string
}) {
  const [ref, seen] = useSeen<HTMLSpanElement>()
  return (
    <span ref={ref} aria-hidden className={`relative block ${className}`}>
      <span className="led block">
        <span
          className="led-fill"
          style={{ width: `${value}%`, background: color ?? (quiet ? 'var(--ink-2)' : undefined), animationDelay: `${delay}ms`, animationPlayState: seen ? 'running' : 'paused' }}
        />
      </span>
      {/* Outside the segments, which would cut it. */}
      {mark != null && <span className="led-mark" style={{ left: `${Math.max(0, Math.min(100, mark))}%` }} />}
    </span>
  )
}

/** Grey shapes that shimmer where a list is about to appear. */
export function Skeleton({ rows = 3, label }: { rows?: number; label: string }) {
  return (
    <div className="space-y-2.5" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, k) => (
        <div key={k} className="skeleton h-[84px]" />
      ))}
    </div>
  )
}

export function StatTile({
  label,
  value,
  unit,
  sub,
  onClick,
  active,
  share,
  big,
  small,
  aside,
}: {
  label: string
  value: ReactNode
  unit?: string
  sub?: ReactNode
  onClick?: () => void
  active?: boolean
  /** The number as a share (0..1), shown as a row of segments under it. */
  share?: number
  /** The number of the panel: across all its columns, and large. */
  big?: boolean
  /** A word or a number of less weight, in a lower tile. */
  small?: boolean
  /** A small drawing in the top right corner, e.g. the angle from the wind. */
  aside?: ReactNode
}) {
  const body = (
    <>
      {aside && <span className="pointer-events-none absolute top-2.5 right-2.5">{aside}</span>}
      <p className="font-display text-[15px] leading-tight font-semibold text-ink-2">{label}</p>
      <p className={`tabular ${big ? 'big-number mt-1 text-[64px]' : small ? 'mt-0.5 font-display text-[20px] leading-tight font-semibold' : 'mt-1 font-display text-[30px] leading-none font-bold'}`}>
        {value}
        {unit && <span className="ml-1 text-[16px] font-semibold text-ink-2 not-italic">{unit}</span>}
      </p>
      {sub && <p className="mt-1 text-xs leading-tight text-ink-2">{sub}</p>}
      {share != null && <LedBar value={share * 100} className="mt-2 w-full" />}
    </>
  )
  const cls = `relative flex min-w-0 flex-[1_1_calc(100%/var(--cols,2)-2px)] flex-col items-start justify-start bg-[var(--zone,var(--surface))] px-3.5 text-left ${small ? 'py-2' : 'min-h-[88px] py-3'} ${big ? 'basis-full' : ''} ${active ? 'ring-2 ring-inset ring-[var(--accent-text)]' : ''}`
  return onClick ? (
    <button type="button" onClick={onClick} className={`press ${cls} hover:bg-surface-2 focus-visible:outline-offset-[-2px]`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  )
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
  compact = false,
  track = 'bg-surface-2',
}: {
  /** Null: none chosen yet. */
  value: T | null
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  label: string
  /** Tighter, for four or more options on a phone. */
  compact?: boolean
  /** The ground under the options: another one where the box around is already surface-2. */
  track?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const marker = useSlidingMarker(box, '[aria-checked="true"]', `${value}/${options.map((o) => o.label).join()}`)
  return (
    // Too long for the screen, it slides under the finger.
    <div ref={box} role="radiogroup" aria-label={label} className={`relative inline-flex max-w-full overflow-x-auto rounded-full p-1 align-top [scrollbar-width:none] ${track}`}>
      {marker && <span aria-hidden className="slide absolute top-1 bottom-1 left-0 rounded-full bg-ink" style={{ width: marker.w, transform: `translateX(${marker.x}px)` }} />}
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={`relative shrink-0 rounded-full font-display font-semibold whitespace-nowrap transition-colors ${compact ? 'px-2.5 py-1 text-[15px]' : 'px-3.5 py-1.5 text-[16px]'} ${
            o.value === value ? 'text-page' : 'text-ink-2 hover:text-ink'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A choice that switches on and off on its own, among others that can be on with it. */
export function Chip({ on, onClick, disabled, children }: { on: boolean; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      disabled={disabled}
      onClick={onClick}
      className={`press inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 py-1 text-left font-display text-[16px] leading-tight font-semibold disabled:opacity-40 ${
        on ? 'bg-ink text-page' : 'bg-surface-2 text-ink-2 hover:text-ink'
      }`}
    >
      {on && <IconCheck width={16} height={16} strokeWidth={3} className="-ml-0.5 shrink-0" />}
      {children}
    </button>
  )
}

/** Tabs with a line sliding under the open one. */
export function SlidingTabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  const box = useRef<HTMLDivElement>(null)
  const marker = useSlidingMarker(box, '[aria-selected="true"]', value)
  return (
    <div ref={box} role="tablist" aria-label={label} className="relative flex gap-1 border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={`flex-1 px-1 py-2.5 font-display text-[17px] font-semibold transition-colors ${value === t.id ? 'text-ink' : 'text-ink-2 hover:text-ink'}`}
        >
          {t.label}
        </button>
      ))}
      {marker && <span aria-hidden className="slide absolute bottom-0 left-0 h-[3px] rounded-full bg-[var(--bar)]" style={{ width: marker.w, transform: `translateX(${marker.x}px)` }} />}
    </div>
  )
}

/** Short stroke in a series colour: the identity key beside a text label. */
export function LineKey({ color }: { color: string }) {
  return <span aria-hidden className="inline-block h-[3px] w-4 shrink-0 rounded-full align-middle" style={{ background: color }} />
}

/** Status shown with an icon and a word, never colour alone. */
export function Outcome({ ok, fell, okText = 'In foil', koText = 'Toccato' }: { ok: boolean; fell?: boolean; okText?: string; koText?: string }) {
  if (fell) koText = 'Caduta'
  return (
    <span className={`inline-flex items-center gap-1 text-sm font-medium ${ok ? 'text-good-text' : 'text-critical'}`}>
      <span
        aria-hidden
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] text-white"
        style={{ background: ok ? 'var(--good)' : 'var(--critical)' }}
      >
        {ok ? '✓' : '✕'}
      </span>
      {ok ? okText : koText}
    </span>
  )
}
