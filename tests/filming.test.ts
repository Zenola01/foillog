import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clampView, zoomAt } from '../src/lib/closer'
import { finishLeft, startTake } from '../src/lib/recorder'
import { deleteRecording, fileName, fileOf, joined, lasting, listRecordings, pieceWriter, putPiece, saveRecording, type Recording } from '../src/lib/recordings'
import { localIso, parseCreationDate, startOf, wholeMinutes, writtenTimes } from '../src/lib/videoData'
import { readFrames, readVideoInfo, tidyVideo } from '../src/lib/videoFile'
import { drawStamp, fmtExact, stampLines } from '../src/lib/videoStamp'

const AT = new Date(2027, 0, 2, 14, 4, 58, 250).getTime()
const TORBOLE: [number, number] = [45.87012, 10.8734]

describe('what is written on the picture', () => {
  it('has the time to the tenth, cut short as on a watch', () => {
    expect(fmtExact(AT)).toBe('14:04:58,2')
    expect(fmtExact(AT + 1749)).toBe('14:04:59,9')
    expect(fmtExact(AT + 1750)).toBe('14:05:00,0')
  })

  it('has the place and the day, and says when nobody has checked the time', () => {
    expect(stampLines({ at: AT, sure: true, place: 'Torbole' })).toEqual(['Torbole, 2 gen 2027'])
    expect(stampLines({ at: AT, sure: false, place: null })).toEqual(['2 gen 2027', 'Ora del telefono'])
  })

  /** What is drawn in a frame of 1920×1080: the box behind, if any, then each piece of writing. */
  const drawn = (style: { size: number; clear: number; color: string }) => {
    const out = { box: null as { fill: string; w: number; h: number } | null, text: '', fills: new Set<string>(), edges: new Set<string>(), right: 0, bottom: 0 }
    let shape = [0, 0]
    const size = () => Number(/([\d.]+)px/.exec(ctx.font)![1])
    const ctx = {
      font: '',
      fillStyle: '',
      strokeStyle: '',
      save() {},
      restore() {},
      beginPath() {},
      measureText: (s: string) => ({ width: s.length * size() * 0.45 }),
      roundRect: (x: number, y: number, w: number, h: number) => (shape = [x + w, y + h]),
      fill: () => (out.box = { fill: ctx.fillStyle, w: shape[0], h: shape[1] }),
      strokeText: () => out.edges.add(ctx.strokeStyle),
      fillText: (s: string, x: number, y: number) => {
        out.text += s
        out.fills.add(ctx.fillStyle)
        out.right = Math.max(out.right, x + ctx.measureText(s).width)
        out.bottom = Math.max(out.bottom, y)
      },
    }
    drawStamp(ctx as unknown as CanvasRenderingContext2D, 1920, 1080, { at: AT, sure: true, place: 'Torbole' }, style)
    return out
  }

  it('wears the colour and the size chosen, inside its background', () => {
    const usual = drawn({ size: 1, clear: 0.3, color: '#ffffff' })
    expect(usual.text).toBe('14:04:58,2Torbole, 2 gen 2027')
    expect([...usual.fills]).toEqual(['#ffffff'])
    expect(usual.box!.fill).toBe('rgba(10, 13, 15, 0.70)')
    expect(usual.right).toBeLessThan(usual.box!.w)
    expect(usual.bottom).toBeLessThan(usual.box!.h)
    const big = drawn({ size: 1.6, clear: 0.3, color: '#ffd60a' })
    expect([...big.fills]).toEqual(['#ffd60a'])
    expect((big.box!.h - 37.8) / (usual.box!.h - 37.8)).toBeCloseTo(1.6, 6)
  })

  it('has a dark edge in place of the background, the less there is of it', () => {
    expect(drawn({ size: 1, clear: 0, color: '#ffffff' }).edges.size).toBe(0)
    expect([...drawn({ size: 1, clear: 0.7, color: '#ffffff' }).edges]).toEqual(['rgba(0, 0, 0, 0.40)'])
    const none = drawn({ size: 1, clear: 1, color: '#ffffff' })
    expect(none.box).toBeNull()
    expect([...none.edges]).toEqual(['rgba(0, 0, 0, 0.70)'])
  })
})

/** What was written on the frame there at the start, then on `n` more at thirty a second. */
const written = (n: number) => Float64Array.from({ length: n + 1 }, (_, i) => (i ? AT + 210 + (i * 1000) / 30 : AT))

describe('the time of each frame of the file', () => {
  it('is the one written on it, when they are all there', () => {
    const times = written(90)
    const at = times.slice(1).map((t) => (t - times[1]) / 1000 + 0.002)
    expect([...writtenTimes(at, times)]).toEqual([...times.slice(1)])
  })

  it('counts the frame that was there before, when the browser puts it in the file', () => {
    const times = written(90)
    // As Safari does: each a few hundredths off, and the sound's clock a little fast.
    const at = times.map((t, i) => 0.047 + ((t - times[0]) / 1000) * 1.016 + ((i * 7) % 5) * 0.008)
    expect([...writtenTimes(at, times)]).toEqual([...times])
  })

  it('goes on past the last one written down, and leaves out those that are not in the file', () => {
    const times = written(90)
    const at = times.slice(1).map((t) => (t - times[1]) / 1000)
    const longer = Float64Array.from([...at, at[89] + 0.03])
    expect(writtenTimes(longer, times)[90]).toBeCloseTo(times[90] + 30, 3)
    // Cut short while filming: the last ones had not got to the file yet.
    expect([...writtenTimes(at.slice(0, 75), times)]).toEqual([...times.slice(1, 76)])
  })

  it('follows the clock of the file when some were left out on the way', () => {
    const times = written(400)
    const kept = Array.from({ length: 400 }, (_, i) => i).filter((i) => i % 20 || i < 120)
    const at = Float64Array.from(kept, (i) => (times[i + 1] - times[1]) / 1000)
    const found = writtenTimes(at, times)
    kept.forEach((i, k) => expect(Math.abs(found[k] - times[i + 1])).toBeLessThan(5))
  })

  it('still has one when nothing was drawn after the start', () => {
    expect([...writtenTimes(Float64Array.of(0), Float64Array.of(AT))]).toEqual([AT])
  })

  it('says where the file begins, and the whole minutes in it', () => {
    const at = Float64Array.from({ length: 3000 }, (_, i) => i / 30)
    expect(startOf(at, at.map((s, i) => AT + s * 1000 + (i % 7 ? 0 : 60)))).toBeCloseTo(AT, 3)
    const minutes = wholeMinutes(AT, at)
    expect(minutes.map((m) => fmtExact(m.ms))).toEqual(['14:05:00,0', '14:06:00,0'])
    for (const m of minutes) {
      expect(AT + at[m.frame] * 1000).toBeGreaterThanOrEqual(m.ms)
      expect(AT + at[m.frame - 1] * 1000).toBeLessThan(m.ms)
    }
    expect(wholeMinutes(AT, Float64Array.of(0, 1))).toEqual([])
  })

  it('writes the date as iPhones do', () => {
    expect(localIso(AT)).toMatch(/^2027-01-02T14:04:58[+-]\d{4}$/)
    expect(parseCreationDate(localIso(AT))).toBe(AT - 250)
  })
})

/** A video as browsers record it, in fragments, with made-up pictures and sound: where they are in it (s). */
async function recorded(frames: number[], sounds: number[]): Promise<Blob> {
  const mb = await import('mediabunny')
  const target = new mb.BufferTarget()
  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'fragmented' }), target })
  const video = new mb.EncodedVideoPacketSource('vp9')
  const audio = new mb.EncodedAudioPacketSource('aac')
  output.addVideoTrack(video)
  output.addAudioTrack(audio)
  await output.start()
  const packet = (i: number, key: boolean, at: number, lasts: number) => new mb.EncodedPacket(new Uint8Array(40).fill(i % 251), key ? 'key' : 'delta', at, lasts)
  let heard = 0
  const soundsUntil = async (s: number) => {
    for (; sounds[heard] <= s; heard++) {
      const decoderConfig = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 1, description: Uint8Array.of(0x11, 0x88) }
      await audio.add(packet(heard, true, sounds[heard], 1024 / 48000), { decoderConfig })
    }
  }
  for (const [i, at] of frames.entries()) {
    await soundsUntil(at)
    await video.add(packet(i, i % 30 === 0, at, 1 / 30), { decoderConfig: { codec: 'vp09.00.40.08', codedWidth: 1920, codedHeight: 1080 } })
  }
  await soundsUntil(Infinity)
  await output.finalize()
  return new Blob([target.buffer!], { type: 'video/mp4' })
}

/** Where the sounds are in a file (s), and what each one holds. */
async function soundsOf(file: Blob): Promise<[number, number][]> {
  const mb = await import('mediabunny')
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS })
  const out: [number, number][] = []
  for await (const p of new mb.EncodedPacketSink((await input.getPrimaryAudioTrack())!).packets()) out.push([p.timestamp, p.data[0]])
  input.dispose()
  return out
}

const evenly = (n: number, step: number, from = 0) => Array.from({ length: n }, (_, i) => from + i * step)

describe('a video put in order', () => {
  it('has each frame at its own time, the sound at its own, and says when it starts and where', async () => {
    const times = written(90)
    const raw = await recorded(evenly(90, 1 / 30), evenly(160, 1024 / 48000))
    const frames = await readFrames(raw)
    const time = writtenTimes(frames.at, times)
    const pieces: Uint8Array[] = []
    const writer = { size: 0 }
    const made = await tidyVideo(raw, frames, { time, sound: AT + 20, pos: TORBOLE }, async (data, position) => {
      expect(position).toBe(writer.size)
      writer.size += data.length
      pieces.push(data.slice())
    })
    const file = new File(pieces as BlobPart[], 'prova.mp4', { type: 'video/mp4' })
    expect(made.start).toBe(times[1])
    expect([made.width, made.height]).toEqual([1920, 1080])
    const { at } = await readFrames(file)
    expect(at).toHaveLength(90)
    at.forEach((s, i) => expect(made.start + s * 1000).toBeCloseTo(times[i + 1], 0))
    // The sound began before the first frame: that part is left out, the rest stays where it was heard.
    const sounds = await soundsOf(file)
    const first = Math.ceil(((times[1] - AT - 20) / 1000) * (48000 / 1024))
    expect(sounds[0][1]).toBe(first)
    for (const [s, i] of sounds) expect(made.start + s * 1000).toBeCloseTo(AT + 20 + (i * 1024) / 48, 0)
    const info = await readVideoInfo(file, [0, 1])
    expect(info.start).toBeCloseTo(made.start, 3)
  })

  it('keeps two frames that came together in the order they came, as Safari can swap their places', async () => {
    const places = evenly(25, 1 / 30)
    places[20] = places[19] - 1 / 600
    const raw = await recorded(places, [0])
    const frames = await readFrames(raw)
    expect(frames.order).toEqual(Uint32Array.from(evenly(25, 1)))
    // Frames that the encoder sends ahead of their turn still go back to it.
    expect((await readFrames(await recorded([0, 0.1, 1 / 30, 2 / 30], [0]))).order).toEqual(Uint32Array.of(0, 3, 1, 2))
  })
})

const filmed = (id: string, more: Partial<Recording> = {}): Recording => ({
  id,
  start: AT,
  duration: 3,
  width: 1920,
  height: 1080,
  within: 20,
  pos: TORBOLE,
  type: 'video/mp4',
  size: 0,
  file: 'tidy',
  poster: null,
  ...more,
})

describe('the videos kept on the device', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('are kept in memory where the browser keeps nothing, and go with all their pieces', async () => {
    expect(await lasting()).toBe(false)
    const r = filmed('a')
    await saveRecording(r)
    for (const [k, text] of ['uno ', 'due ', 'tre'].entries()) await putPiece('a', 'tidy', k, new Blob([text]))
    await putPiece('ab', 'tidy', 0, new Blob(['altro']))
    const f = await fileOf(r)
    expect(await f.text()).toBe('uno due tre')
    expect([f.name, f.type, f.lastModified]).toEqual(['FoilLog 2027-01-02 14.04.58.mp4', 'video/mp4', AT + 3000])
    expect(fileName({ start: AT, type: 'video/webm' })).toMatch(/\.webm$/)
    await deleteRecording(r)
    expect(await listRecordings()).toEqual([])
    expect((await joined('a', 'tidy')).size).toBe(0)
    expect(await (await joined('ab', 'tidy')).text()).toBe('altro')
  })

  it('are written in pieces, with late corrections to what is already there', async () => {
    const w = pieceWriter('w', 'tidy')
    const bytes = (...b: number[]) => Uint8Array.from(b)
    await w.write(bytes(1, 2, 3, 4), 0)
    await w.write(bytes(5, 6, 7), 4)
    await w.write(bytes(9, 9), 5)
    await w.write(bytes(8), 0)
    expect(w.size()).toBe(7)
    expect([...new Uint8Array(await (await joined('w', 'tidy')).arrayBuffer())]).toEqual([8, 2, 3, 4, 5, 9, 9])
    await expect(w.write(bytes(1, 1), 3)).rejects.toThrow()
  })

  it('are put in order at the next opening, when the app was closed while filming', async () => {
    vi.stubGlobal('navigator', { locks: { request: async (_: string, __: unknown, job: (lock: unknown) => unknown) => job({}) } })
    const times = written(60)
    const raw = await recorded(evenly(50, 1 / 30), evenly(80, 1024 / 48000))
    // Written down by the page's own clock, which began at some moment of its own.
    const shift = AT - 5000
    await saveRecording(filmed('cut', { file: 'raw', unfinished: true, shift }))
    await putPiece('cut', 'raw', 0, raw.slice(0, 3000))
    await putPiece('cut', 'raw', 1, raw.slice(3000))
    await putPiece('cut', 'times', 0, new Blob([Float64Array.of(5010, ...times.map((t) => t - shift))]))
    finishLeft()
    await vi.waitFor(async () => expect((await listRecordings())[0].unfinished).toBeUndefined())
    const [r] = await listRecordings()
    expect(r.file).toBe('tidy')
    expect(r.start).toBeCloseTo(times[1], 3)
    expect(r.duration).toBeCloseTo(50 / 30, 2)
    expect((await readFrames(await fileOf(r))).at).toHaveLength(50)
    // The sound began 10 ms after the frame that was there, and has 45 of nothing ahead of it.
    expect((await soundsOf(await fileOf(r)))[0][1]).toBe(Math.ceil(((times[1] - AT - 10 + 45) * 48) / 1024))
    await vi.waitFor(async () => expect((await joined('cut', 'raw')).size + (await joined('cut', 'times')).size).toBe(0))
  })
})

/** A recorder that gives what it is told to, when it is told to. */
class MadeUpRecorder {
  static isTypeSupported = () => true
  static last: MadeUpRecorder
  state = 'inactive'
  /** What it still has when it is stopped. */
  rest = new Blob([])
  ondataavailable?: (e: { data: Blob }) => void
  onstop?: () => void
  constructor() {
    MadeUpRecorder.last = this
  }
  start() {
    this.state = 'recording'
  }
  give(data: Blob) {
    this.ondataavailable?.({ data })
  }
  stop() {
    this.state = 'inactive'
    this.give(this.rest)
    this.onstop?.()
  }
}

describe('a video under way', () => {
  /** The page's own clock reads 5000 when it begins. */
  const exact = { shift: AT - 5000, within: 15 }
  const phone = { shift: AT - 5000 + 700, within: null }
  const begin = (time: { shift: number; within: number | null }) => {
    vi.stubGlobal('MediaRecorder', MadeUpRecorder)
    vi.stubGlobal('MediaStream', class {})
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null, toBlob: (done: (b: null) => void) => done(null) }) })
    vi.stubGlobal('navigator', { locks: { request: async (_: string, job: () => unknown) => job() } })
    vi.spyOn(performance, 'now').mockReturnValueOnce(5000)
    const canvas = { width: 1920, height: 1080, captureStream: () => ({ getVideoTracks: () => [{ stop() {} }] }) }
    const ended = vi.fn()
    const take = startTake(canvas as unknown as HTMLCanvasElement, { getAudioTracks: () => [] } as unknown as MediaStream, { time, before: 4990, pos: TORBOLE }, ended)
    return { take, recorder: MadeUpRecorder.last, ended }
  }
  /** When each of 40 frames was taken, by the page's own clock. */
  const taken = evenly(40, 1000 / 30, 5210)
  const raw = () => recorded(evenly(40, 1 / 30), evenly(60, 1024 / 48000))
  const last = async () => (await listRecordings())[0]

  beforeEach(async () => {
    for (const r of await listRecordings()) await deleteRecording(r)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('goes by the exact time as soon as there is one, for what is already filmed too', async () => {
    const { take, recorder } = begin(phone)
    recorder.rest = await raw()
    expect(take.time(phone)).toBe(phone)
    for (const at of taken.slice(0, 20)) take.frame(at)
    expect(take.time(exact)).toBe(exact)
    for (const at of taken.slice(20)) take.frame(at)
    // From then on it stays the same, or the time on the picture would jump.
    expect(take.time({ shift: exact.shift + 9, within: 8 })).toBe(exact)
    recorder.give(new Blob([]))
    recorder.stop()
    await vi.waitFor(async () => expect((await last()).unfinished).toBeUndefined())
    const r = await last()
    expect([r.file, r.within]).toEqual(['tidy', 15])
    expect(r.start).toBeCloseTo(AT + 210, 3)
    expect(r.duration).toBeCloseTo(40 / 30, 2)
  })

  it('waits for its first piece when it is stopped before, and is not lost', async () => {
    const { take, recorder, ended } = begin(exact)
    for (const at of taken) take.frame(at)
    take.stop()
    take.stop()
    expect(recorder.state).toBe('recording')
    recorder.give(await raw())
    expect(recorder.state).toBe('inactive')
    expect(ended.mock.calls).toEqual([[null]])
    await vi.waitFor(async () => expect((await last()).file).toBe('tidy'))
  })

  it('says so when nothing at all comes, and leaves nothing behind', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const { take, recorder, ended } = begin(exact)
    for (const at of taken) take.frame(at)
    take.stop()
    vi.advanceTimersByTime(3900)
    expect(recorder.state).toBe('recording')
    vi.advanceTimersByTime(200)
    expect(recorder.state).toBe('inactive')
    expect(ended.mock.calls).toEqual([['Il video non si è registrato: riprova.']])
    vi.useRealTimers()
    await vi.waitFor(async () => expect(await listRecordings()).toEqual([]))
  })
})

describe('a closer look at the picture', () => {
  it('keeps the point under the fingers where it is', () => {
    const v = zoomAt({ scale: 1, x: 0, y: 0 }, 2, 100, 50, 400, 200)
    expect(v).toEqual({ scale: 2, x: -100, y: -50 })
    expect(zoomAt(v, 2, 100, 50, 400, 200)).toEqual({ scale: 4, x: -300, y: -150 })
  })

  it('never shows beyond the edges', () => {
    expect(clampView({ scale: 2, x: 30, y: -900 }, 400, 200)).toEqual({ scale: 2, x: 0, y: -200 })
    expect(clampView({ scale: 0.4, x: -30, y: 5 }, 400, 200)).toEqual({ scale: 1, x: 0, y: 0 })
  })
})
