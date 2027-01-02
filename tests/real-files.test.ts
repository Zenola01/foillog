import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyzeTrack } from '../src/lib/analysis/analyze'
import { processTrack } from '../src/lib/analysis/clean'
import { maneuverDetails } from '../src/lib/analysis/maneuverDetail'
import { sessionScores } from '../src/lib/analysis/scores'
import { tracksFromText } from '../src/lib/clipboardTracks'
import { parseFile } from '../src/lib/parsers/detect'
import { TrackBuilder } from '../src/lib/parsers/trackBuilder'

// Real sessions kept on this computer only: the folder is git-ignored, so these tests are
// skipped anywhere else (including the online build).
const DIR = process.env.FOILLOG_TRACKS ?? join(import.meta.dirname, '..', 'tracce test')
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => /\.(gpx|vkx|csv)$/i.test(f)) : []

function load(name: string) {
  const buf = readFileSync(join(DIR, name))
  const parsed = parseFile(name, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
  const { track } = processTrack(parsed.track)
  return { parsed, track, a: analyzeTrack(track, parsed.wind, { foilOnKn: 7, windOverride: 60 }) }
}

describe.skipIf(files.length === 0)('real sessions', () => {
  it.each(files)('%s parses and gives plausible numbers', (name) => {
    const { track, a } = load(name)
    expect(track.t.length).toBeGreaterThan(100)
    const kn = (a.summary.records.s2 ?? 0) * (3600 / 1852)
    expect(kn).toBeGreaterThan(3)
    expect(kn).toBeLessThan(45)
    expect(a.summary.distance).toBeGreaterThan(100)
  })

  it.each(files)('%s pasted as base64 (the «FoilLog» shortcut) reads like the file itself', async (name) => {
    const buf = readFileSync(join(DIR, name))
    const [f] = tracksFromText(buf.toString('base64').replace(/(.{76})/g, '$1\n'))
    expect(f.name.split('.').pop()).toBe(name.split('.').pop()!.toLowerCase())
    const pasted = parseFile(f.name, await f.arrayBuffer())
    const direct = parseFile(name, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
    expect(pasted.track.t.length).toBe(direct.track.t.length)
  })

  it.each(files)('%s gives plausible manoeuvre details', (name) => {
    const { track, a } = load(name)
    const ds = maneuverDetails(track, a.maneuvers, 60).filter((d) => d != null)
    expect(ds.length).toBeGreaterThan(0)
    for (const d of ds) {
      // The passage is at the origin, within a couple of GPS points.
      const p = d.t.reduce((b, x, i) => (Math.abs(x) < Math.abs(d.t[b]) ? i : b), 0)
      expect(Math.hypot(d.x[p], d.y[p])).toBeLessThan(25)
      if (d.turnRate != null) {
        expect(d.turnRate).toBeGreaterThan(3)
        expect(d.turnRate).toBeLessThan(120)
      }
      if (d.radius != null) expect(d.radius).toBeGreaterThan(1)
    }
  })

  it('the same track at 1 Hz gives about the same turn rate as at 5 Hz', () => {
    // Every 5 Hz track, again at 1 Hz: one point in five.
    const fast = files.filter((f) => f.endsWith('.vkx')).map(load).filter(({ track: { t } }) => (t[t.length - 1] - t[0]) / t.length < 300)
    if (!fast.length) return
    const ratios = fast.flatMap(({ track, a }) => {
      const b = new TrackBuilder()
      for (let i = 0; i < track.t.length; i += 5) b.push(track.t[i], track.lat[i], track.lon[i])
      const slow = processTrack(b.build()).track
      const sa = analyzeTrack(slow, null, { foilOnKn: 7, windOverride: 60 })
      const coarse = maneuverDetails(slow, sa.maneuvers, 60)
      return maneuverDetails(track, a.maneuvers, 60).flatMap((d) => {
        const m = d && coarse.find((x) => x && Math.abs(slow.t[x.maneuver.at] - track.t[d.maneuver.at]) < 3000)
        return d?.turnRate && m && m.turnRate ? [m.turnRate / d.turnRate] : []
      })
    })
    expect(ratios.length).toBeGreaterThan(3)
    ratios.sort((x, y) => x - y)
    const median = ratios[ratios.length >> 1]
    expect(median).toBeGreaterThan(0.9)
    expect(median).toBeLessThan(1.1)
    // A very quick turn (40°/s on 18/12/2026) lasts about two points at 1 Hz, so a few read far off.
    expect(ratios.filter((r) => r > 0.8 && r < 1.25).length / ratios.length).toBeGreaterThanOrEqual(0.8)
  })

  it('a VKX and its GPX export give the same analysis', () => {
    const pairs = files
      .filter((f) => f.toLowerCase().endsWith('.vkx'))
      .map((v) => [v, files.find((g) => g.toLowerCase() === v.toLowerCase().replace(/\.vkx$/, '.gpx'))] as const)
      .filter((p): p is readonly [string, string] => p[1] != null)
    for (const [vkx, gpx] of pairs) {
      const x = load(vkx)
      const y = load(gpx)
      expect(y.track.t.length).toBe(x.track.t.length)
      expect(y.a.summary.distance).toBeCloseTo(x.a.summary.distance, -1)
      expect(y.a.summary.records.s2).toBeCloseTo(x.a.summary.records.s2!, 1)
      expect(y.a.summary.jibes).toBe(x.a.summary.jibes)
      // Orientation from the quaternion must match the heel/trim the converter wrote.
      if (x.track.roll && y.track.roll && x.track.pitch && y.track.pitch) {
        for (let i = 0; i < x.track.t.length; i += 97) {
          expect(Math.abs(x.track.roll[i] - y.track.roll[i])).toBeLessThan(0.6)
          expect(Math.abs(x.track.pitch[i] - y.track.pitch[i])).toBeLessThan(0.6)
        }
      }
    }
  })

  // Looked at one fall at a time (2 January 2027): a tack or a jibe cut short is a failed one, a sudden stop
  // is a fall; slowing down and stopping, and half a tack at the end of the session, are nothing.
  const counts: [string, number, string][] = [
    ['Atlas III 7-9-2026.vkx', 70, 'tacks 1/1, jibes 6/6, falls 0'],
    ['Atlas III 07-12-2026.vkx', 69, 'tacks 17/20, jibes 22/24, falls 3'],
    ['Atlas III 18-12-2026.vkx', 151, 'tacks 26/32, jibes 36/38, falls 13'],
    ['Atlas III 19-12-2026.vkx', 218, 'tacks 10/12, jibes 17/17, falls 5'],
    ['Atlas III 29-12-2026.vkx', 297, 'tacks 3/4, jibes 5/6, falls 1'],
  ]
  it.each(counts.filter(([name]) => files.includes(name)))('%s: manoeuvres and falls', (name, windOverride, expected) => {
    const { parsed, track } = load(name)
    const { summary: s } = analyzeTrack(track, parsed.wind, { foilOnKn: 7, windOverride })
    expect(`tacks ${s.tacksFoiled}/${s.tacks}, jibes ${s.jibesFoiled}/${s.jibes}, falls ${s.falls}`).toBe(expected)
  })

  it.skipIf(!files.includes('Atlas III 19-12-2026.vkx'))('a session of reaches with a few real runs has a downwind score', () => {
    // 19/12/2026: back and forth across the wind, 70 s beyond 130° and about 4 minutes from 115°.
    const name = 'Atlas III 19-12-2026.vkx'
    const buf = readFileSync(join(DIR, name))
    const parsed = parseFile(name, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
    const { perf } = analyzeTrack(processTrack(parsed.track).track, parsed.wind, { foilOnKn: 7 }).summary
    expect(perf!.down!.seconds).toBeGreaterThan(180)
    expect(sessionScores(perf, null)!.down).toBeGreaterThan(70)
  })
})
