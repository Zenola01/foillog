import type { ExactTime } from './exactTime'
import { deleteRecording, dropPieces, fileOf, joined, listRecordings, pieceWriter, putPiece, saveRecording, type Recording } from './recordings'
import { HOLD_MS, startOf, writtenTimes } from './videoData'
import { exportSize, readFrames, tidyVideo } from './videoFile'

// Filming. The camera's picture is drawn on a canvas with the time over it, and the canvas is what is recorded:
// the time is then part of the picture, wherever the video ends up. It is also the way round iPhones that turn
// on its side what they record straight from the camera (WebKit 323550).

/** Wide also with the phone upright: iPhones turn the picture by themselves. */
const VIDEO: MediaTrackConstraints = { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }
/** The sound as it is: what is made for calls takes a horn or a whistle for noise. */
const AUDIO: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
/** Full HD with the water moving all over (bit/s): about 60 MB a minute. */
const BITRATE = 8_000_000
/** What is filmed is written down this often (ms). */
const PIECE_MS = 1000
/** How long the first piece is waited for when asked to stop before it has come (ms). */
const FIRST_PIECE_MS = 4000
/** The best first: «High» keeps more detail than the plain profile browsers choose by themselves. */
const TYPES = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm']
/** MP4's sound begins with about this much of nothing (ms), left there by its encoder. */
const MP4_SOUND_LAG = 45
/** Longest side of the small picture of a video (px). */
const POSTER_SIDE = 480

/** What went wrong in opening the camera, and what can be done. */
function whyNot(e: unknown): string {
  const name = e instanceof Error ? e.name : ''
  if (name === 'NotAllowedError') return 'Senza il permesso di usare la fotocamera non si può filmare. Per cambiare risposta, chiudi e riapri FoilLog.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Non trovo una fotocamera.'
  if (name === 'NotReadableError' || name === 'AbortError') return 'La fotocamera è occupata: chiudi le altre app che la usano e riprova.'
  return 'La fotocamera non si apre.'
}

/** The camera on the back, with the sound if there is a microphone to be had. */
export async function openCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined' || !('requestVideoFrameCallback' in HTMLVideoElement.prototype)) {
    throw new Error('Questo browser non riesce a filmare.')
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ video: VIDEO, audio: AUDIO })
  } catch {
    // Without the sound, then: it is the picture that counts.
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ video: VIDEO })
  } catch (e) {
    throw new Error(whyNot(e))
  }
}

/** How far the camera can zoom; null when it cannot. */
export function zoomRange(camera: MediaStream): { min: number; max: number } | null {
  const can = camera.getVideoTracks()[0]?.getCapabilities?.() as { zoom?: { min?: number; max?: number } } | undefined
  return can?.zoom?.min && can.zoom.max ? { min: can.zoom.min, max: can.zoom.max } : null
}

export async function setZoom(camera: MediaStream, zoom: number): Promise<void> {
  // With the rest said again: what is left out goes back to what the browser likes.
  await camera.getVideoTracks()[0]?.applyConstraints({ ...VIDEO, advanced: [{ zoom } as MediaTrackConstraintSet] }).catch(() => {})
}

/** A recording under way. */
export interface Take {
  /**
   * The time it goes by, given the one known now: the same from beginning to end, unless nobody had checked it yet
   * when it began. The exact one then holds for what is already filmed too.
   */
  time: (known: ExactTime) => ExactTime
  /** True for a moment at the beginning, when nothing is to be drawn: see HOLD_MS. */
  holding: (now: number) => boolean
  /** To be called with each frame drawn, and when it was taken (performance.now()). */
  frame: (at: number) => void
  stop: () => void
}

/** Held while a video is being filmed or put in order, so that another page open on the same device lets it be. */
const lockOf = (id: string) => `foillog-video-${id}`
/** One is put in order at a time. */
let tidying: Promise<unknown> = Promise.resolve()

/**
 * Starts recording what is drawn on the canvas, with the camera's sound. `before`: when the frame now on it was
 * taken (performance.now()). `onEnd` is called once nothing more is being filmed, with what went wrong if something did; putting
 * the video in order goes on by itself.
 */
export function startTake(
  canvas: HTMLCanvasElement,
  camera: MediaStream,
  { time, before, pos }: { time: ExactTime; before: number; pos: [number, number] | null },
  onEnd: (problem: string | null) => void,
): Take {
  const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t))
  const picture = canvas.captureStream().getVideoTracks()[0]
  const options: MediaRecorderOptions & { videoKeyFrameIntervalDuration?: number } = {
    mimeType: type,
    videoBitsPerSecond: BITRATE,
    audioBitsPerSecond: 128_000,
    // A whole picture every second, where it can be asked for: going back frame by frame is then quick.
    videoKeyFrameIntervalDuration: 1000,
  }
  let recorder: MediaRecorder
  try {
    recorder = new MediaRecorder(new MediaStream([picture, ...camera.getAudioTracks()]), options)
    recorder.start(PIECE_MS)
  } catch {
    picture.stop()
    throw new Error('Questo browser non riesce a registrare.')
  }
  const from = performance.now()
  const id = crypto.randomUUID()
  let letGo = () => {}
  void navigator.locks.request(lockOf(id), () => new Promise<void>((done) => (letGo = done)))
  let kept: Recording = {
    id,
    start: before + time.shift,
    duration: 0,
    width: canvas.width,
    height: canvas.height,
    within: time.within,
    pos,
    type: (type ?? 'video/mp4').split(';')[0],
    size: 0,
    file: 'raw',
    poster: null,
    unfinished: true,
    shift: time.shift,
  }
  /** When it began, when the frame that was there was taken, then each one drawn: written down with the next piece. */
  let times = [from, before]
  let first = true
  let pieces = 0
  let stopped = false
  let problem: string | null = null
  const end = () => {
    if (stopped) return
    stopped = true
    if (recorder.state !== 'inactive') recorder.stop()
  }
  let asked = false
  const stop = () => {
    if (asked) return
    asked = true
    // Of a video stopped before its first piece has come, a second or two in, Safari can give nothing at all.
    if (pieces) end()
    else setTimeout(end, FIRST_PIECE_MS)
  }
  // One thing written after the other: what cannot be written ends the video there.
  let full = false
  let writing: Promise<unknown> = Promise.resolve()
  const write = (job: () => Promise<unknown>) => {
    writing = writing
      .then(() => (full ? undefined : job()))
      .catch(() => {
        full = true
        problem ??= 'Lo spazio su questo dispositivo è finito: il video si ferma qui.'
        end()
      })
  }
  write(() => saveRecording(kept))
  // The browser may throw it away when short of room, unless it is asked not to.
  void navigator.storage?.persist?.().catch(() => {})

  recorder.ondataavailable = ({ data }) => {
    if (!data.size) return
    const k = pieces++
    const fresh = new Blob([Float64Array.from(times)])
    times = []
    write(async () => {
      await putPiece(id, 'times', k, fresh)
      await putPiece(id, 'raw', k, data)
    })
    if (asked) end()
  }
  recorder.onerror = () => {
    problem ??= 'La registrazione si è interrotta.'
    end()
  }
  recorder.onstop = () => {
    stopped = true
    picture.stop()
    if (!pieces) problem ??= 'Il video non si è registrato: riprova.'
    onEnd(problem)
    const all = writing
    tidying = tidying
      .then(() => all)
      .then(() => finish(kept))
      .catch(() => {})
      .finally(letGo)
  }

  return {
    time: (known) => {
      if (time.within == null && known.within != null && !stopped) {
        kept = { ...kept, start: kept.start - time.shift + known.shift, within: known.within, shift: known.shift }
        time = known
        write(() => saveRecording(kept))
      }
      return time
    },
    holding: (now) => now - from < HOLD_MS,
    frame: (at) => {
      if (stopped) return
      times.push(at)
      if (!first) return
      first = false
      kept = { ...kept, start: at + time.shift }
      const poster = posterOf(canvas)
      write(async () => {
        kept = { ...kept, poster: await poster }
        await saveRecording(kept)
      })
    },
    stop,
  }
}

/** A small picture of what is on the canvas. */
async function posterOf(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const scale = POSTER_SIDE / Math.max(canvas.width, canvas.height)
  const small = document.createElement('canvas')
  small.width = Math.round(canvas.width * scale)
  small.height = Math.round(canvas.height * scale)
  small.getContext('2d')?.drawImage(canvas, 0, 0, small.width, small.height)
  return new Promise((done) => small.toBlob(done, 'image/jpeg', 0.75))
}

/**
 * Puts a video in order once filmed, from what was written down. If it cannot be done it is kept as it came, which
 * plays all the same, and tried again another time.
 */
async function finish(r: Recording): Promise<void> {
  const raw = await fileOf({ ...r, file: 'raw' })
  if (!raw.size) return deleteRecording(r)
  const [began, ...times] = new Float64Array(await (await joined(r.id, 'times')).arrayBuffer()).map((t) => t + (r.shift ?? 0))
  let done: Recording = { ...r, size: raw.size, duration: (times[times.length - 1] - times[0]) / 1000, unfinished: undefined }
  try {
    const frames = await readFrames(raw)
    const { at } = frames
    if (!at.length) return await deleteRecording(r)
    const time = writtenTimes(at, Float64Array.from(times))
    done = { ...done, start: startOf(at, time), duration: at[at.length - 1] }
    // Of an earlier try, if it was cut short too.
    await dropPieces(r.id, 'tidy')
    const writer = pieceWriter(r.id, 'tidy')
    const sound = began - (r.type === 'video/mp4' ? MP4_SOUND_LAG : 0)
    const tidy = await tidyVideo(raw, frames, { time, sound, pos: r.pos }, writer.write)
    await saveRecording({ ...done, ...tidy, file: 'tidy', size: writer.size() })
  } catch {
    await saveRecording(done)
    await dropPieces(r.id, 'tidy')
    return
  }
  await dropPieces(r.id, 'raw', 'times')
}

/** Puts in order the videos left behind: cut short by closing the app while filming, or for which there was no room. */
export function finishLeft(): void {
  tidying = tidying
    .then(async () => {
      for (const r of await listRecordings()) {
        if (r.unfinished || r.file === 'raw') await navigator.locks.request(lockOf(r.id), { ifAvailable: true }, (mine) => mine && finish(r)).catch(() => {})
      }
    })
    .catch(() => {})
}

/** The size to film at: the camera's own shape, no larger than what a phone plays well. */
export const filmSize = (video: HTMLVideoElement) => exportSize(video.videoWidth, video.videoHeight)
