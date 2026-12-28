import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { sessionsBetweenCached, type CloudSession } from '../lib/cloud'
import { dayKey, dayRange } from '../lib/crewStats'
import { useLibrary } from '../lib/library'
import { sharedTime, together, type Span } from '../lib/together'
import { Avatar } from './RequireAuth'

/** Sessions on one map at most, this one included (the compare page's limit). */
const MAX = 4

/**
 * Who else was on the water at the same time, from the crew and from this device, with a link that
 * overlays the tracks. Nothing when the session was sailed alone: comparing needs riders together.
 */
export function TogetherBanner({ id, start, end }: { id: string; start: number; end: number }) {
  const { sessions } = useLibrary()
  const { user } = useAuth()
  const [crew, setCrew] = useState<CloudSession[]>([])
  const userId = user?.id

  useEffect(() => {
    if (!userId) {
      setCrew([])
      return
    }
    let alive = true
    const [from, to] = dayRange(dayKey(start))
    sessionsBetweenCached(from, to, userId)
      .then((rows) => alive && setCrew(rows))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [userId, start])

  const me: Span = { start, end }
  const others = [
    ...crew.map((r) => ({ id: `c:${r.id}`, name: r.profile?.display_name ?? 'Rider', start: Date.parse(r.started_at), end: Date.parse(r.ended_at) })),
    ...(sessions ?? []).filter((s) => !s.cloudId).map((s) => ({ id: s.id, name: s.rider, start: s.summary.start, end: s.summary.end })),
  ].filter((o) => o.id !== id && together([me, o]))
  // Longest together first, keeping only riders all on the water at once with this session.
  const chosen: typeof others = []
  for (const o of others.sort((a, b) => sharedTime([me, b]) - sharedTime([me, a]))) {
    if (chosen.length < MAX - 1 && together([me, ...chosen, o])) chosen.push(o)
  }
  if (!chosen.length) return null
  const names = chosen.map((o) => o.name)

  return (
    <Link
      to={`/confronta?ids=${[id, ...chosen.map((o) => o.id)].join(',')}`}
      className="press flex items-center gap-3 rounded-2xl bg-surface py-2 pr-2 pl-3.5"
    >
      <span className="flex shrink-0 -space-x-2">
        {chosen.map((o) => (
          <span key={o.id} className="rounded-full ring-2 ring-[var(--surface)]">
            <Avatar name={o.name} size={30} />
          </span>
        ))}
      </span>
      <span className="min-w-0 flex-1 truncate font-display text-[18px] leading-tight font-semibold">
        <span className="sr-only">In acqua </span>
        <span className="text-ink-2">con </span>
        {names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`}
      </span>
      <span className="shrink-0 rounded-full bg-surface-2 px-4 py-2 font-display text-[16px] font-semibold">Sovrapponi</span>
    </Link>
  )
}
