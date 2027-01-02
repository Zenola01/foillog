import { useSyncExternalStore } from 'react'

// The exact time, the same that a watch set by the satellites shows. A web page cannot read the satellites,
// and the clock of a phone can be off, so the site's own server is asked. It answers in whole seconds, cut
// short: asked just as its second changes, a few answers narrow that down to hundredths.

/** One answer: the server's time (ms, whole seconds), and when it was asked and heard (ms, performance.now()). */
export interface Answer {
  second: number
  sent: number
  heard: number
}

export interface ExactTime {
  /** What to add to performance.now(), and to the time of a camera frame, to have the time (UTC ms). */
  shift: number
  /** How far off it can be (ms); null for the device's own clock, which nobody has checked. */
  within: number | null
}

interface Range {
  lo: number
  hi: number
}

/** Where the shift can still be after one more answer: the server's second had begun, and had not ended. */
export function narrow(r: Range, a: Answer): Range {
  const lo = Math.max(r.lo, a.second - a.heard)
  const hi = Math.min(r.hi, a.second + 1000 - a.sent)
  // Two of the service's machines a hair apart: the truth is between what they say.
  return lo <= hi ? { lo, hi } : { lo: hi, hi: lo }
}

/** Questions sent round each change of second, and how many changes at most. */
const BURST = 6
const BURSTS = 4
/** Near enough (ms, from one end to the other): a frame of video lasts 33. */
const ENOUGH = 40
/** As uncertain as this (ms, either side), the phone's own clock is worth as much. */
const USELESS = 200

/** Asks until the time is known to a few hundredths; null when the server cannot be heard well enough. */
export async function measureTime(ask: () => Promise<Answer | null>, now: () => number, wait: (ms: number) => Promise<unknown>): Promise<ExactTime | null> {
  // The first opens the connection, and takes longer than the others: it only says whether there is one.
  if (!(await ask())) return null
  let range: Range = { lo: -Infinity, hi: Infinity }
  let quickest = Infinity
  const take = (a: Answer | null) => {
    if (!a) return
    range = narrow(range, a)
    quickest = Math.min(quickest, a.heard - a.sent)
  }
  take(await ask())
  // Nothing narrower than the time an answer takes can come out of it.
  for (let k = 0; k < BURSTS && quickest < Infinity && range.hi - range.lo > Math.max(ENOUGH, quickest * 1.2); k++) {
    const t = now()
    const { hi } = range
    const width = hi - range.lo
    // A second S of the server begins, on this clock, between S − hi and S − lo: the questions get there spread over that.
    const first = (s: number) => s - hi - quickest / 2
    let s = Math.ceil((t + hi) / 1000) * 1000
    while (first(s) < t + 5) s += 1000
    const from = first(s) - t
    await Promise.all(
      Array.from({ length: BURST }, async (_, j) => {
        await wait(from + (width * (j + 0.5)) / BURST)
        take(await ask())
      }),
    )
  }
  const within = (range.hi - range.lo) / 2
  return within <= USELESS ? { shift: (range.lo + range.hi) / 2, within } : null
}

/** Any answer carries the time: of a file this small, only the headers. */
async function askServer(): Promise<Answer | null> {
  const sent = performance.now()
  const r = await fetch(`${import.meta.env.BASE_URL}favicon.svg?ora`, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(5000) }).catch(() => null)
  const heard = performance.now()
  const second = Date.parse(r?.headers.get('date') ?? '')
  return Number.isFinite(second) ? { second, sent, heard } : null
}

/** What the page shows: the time, and whether it is being checked for the first time. */
export interface CheckedTime extends ExactTime {
  checking: boolean
}

/** Checked again this often (ms): the clock of a phone drifts by less than a hundredth meanwhile. */
const AGAIN_MS = 5 * 60_000
/** And this soon when the server could not be heard. */
const RETRY_MS = 15_000
/** performance.now() stands still while a phone sleeps: this much (ms) between the two clocks gives it away. */
const SLEPT_MS = 100

const ownShift = () => Date.now() - performance.now()

let time: CheckedTime = { shift: ownShift(), within: null, checking: true }
/** The device's own clock when the time was last checked, and when that was (performance.now()). */
let own = time.shift
let checkedAt = -Infinity
let busy = false
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function show(next: CheckedTime) {
  time = next
  for (const l of listeners) l()
}

async function check() {
  clearTimeout(timer)
  if (busy || !listeners.size || document.visibilityState === 'hidden') return
  const slept = Math.abs(ownShift() - own) > SLEPT_MS
  const due = checkedAt + AGAIN_MS - performance.now()
  if (!slept && time.within != null && due > 0) {
    timer = setTimeout(check, due)
    return
  }
  if (slept) {
    own = ownShift()
    show({ shift: own, within: null, checking: true })
  }
  busy = true
  const found = await measureTime(askServer, () => performance.now(), (ms) => new Promise((r) => setTimeout(r, ms)))
  busy = false
  // Asleep halfway through: the answers no longer mean anything.
  const good = found && Math.abs(ownShift() - own) <= SLEPT_MS ? found : null
  if (good) {
    checkedAt = performance.now()
    show({ ...good, checking: false })
  } else if (time.checking) show({ ...time, checking: false })
  if (listeners.size) timer = setTimeout(check, good ? AGAIN_MS : RETRY_MS)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', check)
    void check()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    window.removeEventListener('online', check)
    document.removeEventListener('visibilitychange', check)
    clearTimeout(timer)
  }
}

/** The exact time, kept checked for as long as something on the page shows it. */
export const useExactTime = () => useSyncExternalStore(subscribe, () => time)
