import { useState } from 'react'
import { Link } from 'react-router-dom'
import { setKudos, type CloudSession } from '../lib/cloud'
import { lineOf } from '../lib/sessionLine'
import type { Settings } from '../lib/settings'
import { IconComment } from './icons'
import { Avatar } from './RequireAuth'
import { SessionLine } from './Scores'

/** The 🤙 button: optimistic, reverts if the server says no. */
export function KudosButton({ s, userId }: { s: Pick<CloudSession, 'id' | 'kudos'>; userId: string }) {
  const [kudos, setK] = useState(s.kudos)
  const [bursts, setBursts] = useState(0)
  const mine = kudos.some((k) => k.user_id === userId)
  return (
    <button
      type="button"
      aria-pressed={mine}
      aria-label={mine ? 'Togli il tuo 🤙' : 'Dai un 🤙'}
      onClick={async () => {
        const before = kudos
        const next = !mine
        if (next) setBursts((b) => b + 1)
        setK(next ? [...kudos, { user_id: userId }] : kudos.filter((k) => k.user_id !== userId))
        try {
          await setKudos(s.id, userId, next)
        } catch {
          setK(before)
        }
      }}
      className={`press relative inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 font-display text-[16px] font-semibold ${
        mine ? 'bg-ink text-page' : 'bg-surface-2 text-ink-2 hover:text-ink'
      }`}
    >
      <span aria-hidden key={bursts} className={bursts ? 'kudos-pop' : undefined}>
        🤙
      </span>
      {bursts > 0 && (
        <span aria-hidden key={`f${bursts}`} className="kudos-float">
          🤙
        </span>
      )}
      <span className="tabular">{kudos.length}</span>
    </button>
  )
}

export function FeedCard({ s, userId, settings }: { s: CloudSession; userId: string; settings: Settings }) {
  const name = s.profile?.display_name ?? 'Rider'
  const comments = s.comments[0]?.count ?? 0
  return (
    <li className="[contain-intrinsic-size:auto_170px] [content-visibility:auto]">
      <div className="flex items-center gap-2">
        <Link to={`/rider/${s.user_id}`}>
          <Avatar name={name} size={26} />
        </Link>
        <p className="min-w-0 flex-1 truncate font-display text-[17px] leading-tight">
          <Link to={`/rider/${s.user_id}`} className="font-semibold">
            {name}
          </Link>
          {s.visibility === 'private' && <span className="font-medium text-ink-2">, solo per te</span>}
        </p>
      </div>
      <Link to={`/c/${s.id}`} className="press mt-2 flex items-center gap-3 rounded-2xl">
        <SessionLine s={s} windSpeed={s.wind_speed} spot={s.spot?.name} line={(spot) => lineOf(s, spot)} settings={settings} />
      </Link>
      <div className="mt-2 flex items-center gap-2">
        <KudosButton s={s} userId={userId} />
        <Link
          to={`/c/${s.id}`}
          className="press inline-flex min-h-9 items-center gap-1.5 rounded-full bg-surface-2 px-3 font-display text-[16px] font-semibold text-ink-2 hover:text-ink"
          aria-label={`${comments} commenti`}
        >
          <IconComment width={16} height={16} />
          <span className="tabular">{comments}</span>
        </Link>
      </div>
    </li>
  )
}
