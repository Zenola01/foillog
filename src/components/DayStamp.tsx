const WEEKDAY = new Intl.DateTimeFormat('it-IT', { weekday: 'short' })
const MONTH = new Intl.DateTimeFormat('it-IT', { month: 'short' })

/** What heads a day (today, yesterday or the day of the week), and its year if it is not this one. */
function dayWords(d: Date): { top: string; year: string } {
  const today = new Date()
  const yest = new Date()
  yest.setDate(today.getDate() - 1)
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString()
  return {
    top: same(d, today) ? 'Oggi' : same(d, yest) ? 'Ieri' : WEEKDAY.format(d),
    year: d.getFullYear() === today.getFullYear() ? '' : ` ${String(d.getFullYear()).slice(2)}`,
  }
}

/** A day as in a ship's log: which day it was, its number large, the month. `quiet`: the colour of the small lines. */
export function DayStamp({ at, quiet = 'text-ink-2', className = '' }: { at: number; quiet?: string; className?: string }) {
  const d = new Date(at)
  const { top, year } = dayWords(d)
  return (
    <span className={`block text-center font-display leading-none ${className}`}>
      <span className={`block text-[15px] font-semibold first-letter:uppercase ${quiet}`}>{top} </span>
      <span className="big-number my-0.5 block text-[34px]">{d.getDate()} </span>
      <span className={`block text-[15px] font-semibold whitespace-nowrap ${quiet}`}>
        {MONTH.format(d)}
        {year}
      </span>
    </span>
  )
}
