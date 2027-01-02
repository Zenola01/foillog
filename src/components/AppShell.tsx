import { useEffect, useRef, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { IconCompare, IconCrew, IconList, IconNotes, IconSettings, IconTrophy, IconVideo, Logo } from './icons'

const NAV = [
  { to: '/', label: 'Uscite', Icon: IconList, end: true },
  { to: '/crew', label: 'Crew', Icon: IconCrew, end: false },
  { to: '/record', label: 'Record', Icon: IconTrophy, end: false },
  { to: '/video', label: 'Video', Icon: IconVideo, end: false },
  { to: '/confronta', label: 'Confronta', Icon: IconCompare, end: false },
  { to: '/appunti', label: 'Appunti', Icon: IconNotes, end: false },
  { to: '/impostazioni', label: 'Altro', Icon: IconSettings, end: false },
]

export function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const active = NAV.findIndex((n) => (n.end ? pathname === n.to : pathname.startsWith(n.to)))
  // A block body: an effect must return nothing or a cleanup function, never scrollTo's result.
  useEffect(() => {
    main.current?.scrollTo(0, 0)
  }, [pathname])
  // The window itself never scrolls; iOS may leave it moved after the keyboard closes, so it goes back.
  useEffect(() => {
    const settle = () =>
      requestAnimationFrame(() => {
        if (window.scrollY !== 0) window.scrollTo(0, 0)
      })
    window.addEventListener('focusout', settle)
    return () => window.removeEventListener('focusout', settle)
  }, [])
  return (
    // The screen is the app's own: the page scrolls inside main, and the bars are part of the layout
    // rather than fixed to the window, which iOS 26 can leave stuck halfway up the screen.
    <div className="relative flex h-full flex-col overflow-clip">
      <button
        type="button"
        onClick={() => main.current?.focus()}
        className="sr-only rounded-full bg-surface px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
      >
        Vai al contenuto
      </button>
      {/* On a phone the page is the whole screen: only the navigation stays, at the bottom. */}
      <header className="safe-top z-30 hidden shrink-0 bg-page md:block">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <Link to="/" translate="no" className="flex items-center gap-2 font-display text-[21px] font-bold">
            <Logo className="h-7 w-7" />
            FoilLog
          </Link>
          <nav className="ml-auto flex gap-1" aria-label="Sezioni">
            {NAV.map(({ to, label, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `rounded-full px-3.5 py-1.5 font-display text-[17px] font-semibold transition-colors ${isActive ? 'bg-surface-2 text-ink' : 'text-ink-2 hover:text-ink'}`
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main ref={main} tabIndex={-1} className="relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain outline-none">
        <div className="mx-auto w-full max-w-6xl px-4 pt-[calc(env(safe-area-inset-top)+1rem)] pb-[calc(7rem+var(--lost-bottom))] md:pt-4 md:pb-12">
          <div key={pathname} className="page-enter">
            {children}
          </div>
        </div>
      </main>
      <nav className="bottom-safe absolute inset-x-3 z-30 md:hidden" aria-label="Sezioni">
        <div
          className="relative grid rounded-2xl border border-line bg-surface shadow-[0_8px_24px_rgba(0,0,0,0.28)]"
          style={{ gridTemplateColumns: `repeat(${NAV.length}, minmax(0, 1fr))` }}
        >
          {active >= 0 && (
            <span
              aria-hidden
              className="slide absolute inset-y-1 left-0 px-1"
              style={{ width: `${100 / NAV.length}%`, transform: `translateX(${active * 100}%)` }}
            >
              <span className="block size-full rounded-xl bg-surface-2" />
            </span>
          )}
          {NAV.map(({ to, label, Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `relative flex flex-col items-center gap-0.5 pt-2 pb-1.5 font-display text-[12.5px] max-[350px]:text-[11.5px] font-semibold transition-colors ${isActive ? 'text-ink' : 'text-ink-2'}`
              }
            >
              <Icon />
              {label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  )
}
