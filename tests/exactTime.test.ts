import { describe, expect, it } from 'vitest'
import { measureTime, narrow, type Answer } from '../src/lib/exactTime'

/** Time that goes by only when everybody is waiting for it. */
function madeUpTime() {
  let now = 1234.5
  const waiting: { at: number; wake: () => void }[] = []
  const wait = (ms: number) => new Promise<void>((wake) => void waiting.push({ at: now + Math.max(0, ms), wake }))
  const run = async <T>(job: Promise<T>): Promise<T> => {
    let done = false
    void job.finally(() => (done = true))
    while (!done) {
      // What has just been woken gets to its next wait first.
      await new Promise((r) => setImmediate(r))
      waiting.sort((a, b) => a.at - b.at)
      const next = waiting.shift()
      if (next) {
        now = next.at
        next.wake()
      }
    }
    return job
  }
  return { now: () => now, wait, run }
}

/** Numbers from 0 to 1 that are the same at every run. */
function dice(seed: number) {
  let s = seed
  return () => ((s = (s * 16807) % 2147483647) / 2147483647)
}

/** A server whose time is this much ahead of ours, `lag` ms away each way. */
function server(time: ReturnType<typeof madeUpTime>, shift: number, lag: () => number) {
  let asked = 0
  const ask = async (): Promise<Answer> => {
    asked++
    const sent = time.now()
    await time.wait(lag())
    const second = Math.floor((time.now() + shift) / 1000) * 1000
    await time.wait(lag())
    return { second, sent, heard: time.now() }
  }
  return { ask, asked: () => asked }
}

const SHIFT = Date.UTC(2027, 0, 2, 13, 5, 7) + 321.7

describe('the exact time, from a server that only says the second', () => {
  it('is found within hundredths, and is never further off than it says', async () => {
    for (let seed = 1; seed <= 60; seed++) {
      const time = madeUpTime()
      const roll = dice(seed)
      const s = server(time, SHIFT + seed * 17.3, () => 8 + roll() * 20)
      const found = (await time.run(measureTime(s.ask, time.now, time.wait)))!
      expect(Math.abs(found.shift - (SHIFT + seed * 17.3))).toBeLessThanOrEqual(found.within! + 1e-3)
      expect(found.within).toBeLessThan(45)
      expect(s.asked()).toBeLessThanOrEqual(26)
    }
  })

  it('says it is less sure when the answers are slow', async () => {
    const time = madeUpTime()
    const roll = dice(5)
    const found = (await time.run(measureTime(server(time, SHIFT, () => 60 + roll() * 120).ask, time.now, time.wait)))!
    expect(Math.abs(found.shift - SHIFT)).toBeLessThanOrEqual(found.within! + 1e-3)
    expect(found.within).toBeGreaterThan(20)
    expect(found.within).toBeLessThan(200)
  })

  it('is not known without an answer, or with answers that take seconds', async () => {
    const time = madeUpTime()
    expect(await time.run(measureTime(async () => null, time.now, time.wait))).toBeNull()
    expect(await time.run(measureTime(server(time, SHIFT, () => 1500).ask, time.now, time.wait))).toBeNull()
  })

  it('puts up with two machines of the server a hair apart', () => {
    const r = narrow({ lo: 100, hi: 110 }, { second: 2000, sent: 2890.5, heard: 1887 })
    expect(r.lo).toBeLessThanOrEqual(r.hi)
  })
})
