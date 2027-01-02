import type { Conversion, StreamTargetChunk } from 'mediabunny'
import { isCoarsePointer } from './theme'
import { localIso, videoStart } from './videoData'

// Reading and writing video files, entirely in the browser: videos stay on the device. The library
// is large, so it is only loaded when a video is actually opened.

/** Longest side of the exported video (px): plenty for a phone, and quick to make and to share. */
const EXPORT_LONG_SIDE = 1920
/** Its bitrate (bit/s). Set outright: left to a quality level, choppy water takes 45 Mbit/s. */
const EXPORT_BITRATE = 10_000_000
/** Our own mark in a video filmed with the app: the exact time it starts at, which the usual date gives only to the second. */
const START_TAG = 'foillog.start'
/** How much of a file is written at a time (bytes). */
const PIECE = 4 * 1024 * 1024

export interface VideoInfo {
  /** Start on the track's clock (ms), when it can be worked out. */
  start: number | null
  duration: number
  width: number
  height: number
}

export async function readVideoInfo(file: File, session: [number, number]): Promise<VideoInfo> {
  const mb = await import('mediabunny')
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS })
  try {
    const video = await input.getPrimaryVideoTrack()
    if (!video) throw new Error('Questo file non contiene un video.')
    const [tags, duration, width, height] = await Promise.all([input.getMetadataTags(), input.computeDuration(), video.getDisplayWidth(), video.getDisplayHeight()])
    const raw = tags.raw?.['com.apple.quicktime.creationdate']
    const exact = Number(tags.raw?.[START_TAG])
    return {
      start: exact > 0 ? exact : videoStart({ creationDate: typeof raw === 'string' ? raw : null, date: tags.date ?? tags.creationTime }, file.lastModified, duration, session),
      duration,
      width,
      height,
    }
  } finally {
    input.dispose()
  }
}

/** Export size: the same shape, at most EXPORT_LONG_SIDE, in even numbers as H.264 requires. */
export function exportSize(width: number, height: number): [number, number] {
  const scale = Math.min(1, EXPORT_LONG_SIDE / Math.max(width, height))
  const even = (v: number) => Math.max(2, Math.round((v * scale) / 2) * 2)
  return [even(width), even(height)]
}

type Ctx2D = OffscreenCanvasRenderingContext2D

export interface VideoExport {
  /** The new file once made, or null if cancelled. Rejects if it fails. */
  done: Promise<File | null>
  cancel: () => void
}

/** Writes a new video with `draw` painted over every frame; `seconds` is the frame's time in the video. */
export function exportVideo(
  file: File,
  info: Pick<VideoInfo, 'width' | 'height'>,
  draw: (ctx: Ctx2D, w: number, h: number, seconds: number) => void,
  onProgress: (share: number) => void,
): VideoExport {
  let conversion: Conversion | null = null
  let cancelled = false
  const run = async (): Promise<File | null> => {
    const mb = await import('mediabunny')
    const [w, h] = exportSize(info.width, info.height)
    const codec = await mb.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width: w, height: h })
    if (!codec) throw new Error('Questo browser non riesce a creare video.')
    const canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d')!
    const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS })
    const target = new mb.BufferTarget()
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target })
    try {
      conversion = await mb.Conversion.init({
        input,
        output,
        tracks: 'primary',
        video: {
          width: w,
          height: h,
          fit: 'fill',
          codec,
          quality: new mb.Quality({ bitrate: EXPORT_BITRATE }),
          forceTranscode: true,
          process: (sample) => {
            sample.draw(ctx, 0, 0, w, h)
            draw(ctx, w, h, sample.timestamp)
            return canvas
          },
        },
        audio: { codec: 'aac' },
        showWarnings: false,
      })
      if (!conversion.isValid) throw new Error('Questo browser non riesce a leggere il formato di questo video.')
      if (cancelled) return null
      conversion.onProgress = onProgress
      await conversion.execute()
    } catch (e) {
      if (cancelled) return null
      throw e
    } finally {
      input.dispose()
    }
    const name = `${file.name.replace(/\.[^.]+$/, '')} con dati.mp4`
    return new File([target.buffer!], name, { type: 'video/mp4' })
  }
  return {
    done: run(),
    cancel: () => {
      cancelled = true
      void conversion?.cancel()
    },
  }
}

export interface Frames {
  /** Where each is in the file (s), in the order they are shown. */
  at: Float64Array
  /** Which of them each one is, in the order they come in the file. */
  order: Uint32Array
}

export async function readFrames(file: Blob): Promise<Frames> {
  const mb = await import('mediabunny')
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS })
  try {
    const video = await input.getPrimaryVideoTrack()
    if (!video) throw new Error('Questo file non contiene un video.')
    const at: number[] = []
    for await (const { timestamp } of new mb.EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) {
      // Of two frames that came together, Safari can put the second a hair before the first.
      const last = at[at.length - 1]
      at.push(last > timestamp && last - timestamp < 0.01 ? last : timestamp)
    }
    const order = new Uint32Array(at.length)
    Array.from(at.keys())
      .sort((a, b) => at[a] - at[b])
      .forEach((i, k) => (order[i] = k))
    return { at: Float64Array.from(at).sort(), order }
  } finally {
    input.dispose()
  }
}

/**
 * Puts in order a video as the browser records it, which comes in fragments that some programs do not open: the
 * same pictures and sound, not encoded again, in a plain file that says when and where it was filmed. Each thing
 * goes where its own time says, since browsers let sound and pictures slip by a few tenths: `time`, when each frame
 * was taken, and `sound`, when the sound begins (UTC ms).
 */
export async function tidyVideo(
  file: Blob,
  { order }: Frames,
  { time, sound: soundFrom, pos }: { time: Float64Array; sound: number; pos: readonly [number, number] | null },
  write: (data: Uint8Array<ArrayBuffer>, position: number) => Promise<void>,
): Promise<{ start: number; duration: number; width: number; height: number }> {
  const mb = await import('mediabunny')
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS })
  try {
    const video = (await input.getPrimaryVideoTrack())!
    const audio = await input.getPrimaryAudioTrack()
    const codecs = [await video.getCodec(), (await audio?.getCodec()) ?? null] as const
    if (!codecs[0]) throw new Error('Il formato di questo video non è conosciuto.')
    const start = time[0]
    const places = time.map((t) => (t - start) / 1000)
    for (let i = 1; i < places.length; i++) places[i] = Math.max(places[i], places[i - 1] + 0.001)
    const last = places.length - 1
    const lasts = (i: number) => (i < last ? places[i + 1] - places[i] : last ? places[last] - places[last - 1] : 1 / 30)

    const output = new mb.Output({
      format: file.type.includes('webm') ? new mb.WebMOutputFormat() : new mb.Mp4OutputFormat({ fastStart: false, metadataFormat: 'mdta' }),
      target: new mb.StreamTarget(new WritableStream<StreamTargetChunk>({ write: (c) => write(c.data, c.position) }), { chunked: true, chunkSize: PIECE }),
    })
    output.setMetadataTags({
      creationTime: new Date(start),
      raw: {
        [START_TAG]: String(start),
        'com.apple.quicktime.creationdate': localIso(start),
        ...(pos && { 'com.apple.quicktime.location.ISO6709': iso6709(pos) }),
      },
    })
    const picture = new mb.EncodedVideoPacketSource(codecs[0])
    output.addVideoTrack(picture)
    const sound = codecs[1] && new mb.EncodedAudioPacketSource(codecs[1])
    if (sound) output.addAudioTrack(sound)
    await output.start()

    const pictureIs = { decoderConfig: (await video.getDecoderConfig()) ?? undefined }
    const soundIs = { decoderConfig: (await audio?.getDecoderConfig()) ?? undefined }
    const frames = new mb.EncodedPacketSink(video).packets()
    const sounds = audio && sound ? new mb.EncodedPacketSink(audio).packets() : null
    let p = await frames.next()
    let q = await sounds?.next()
    let n = 0
    // Side by side, so that neither has to wait in memory for the other.
    while (!p.done || (q && !q.done)) {
      if (!p.done && (!q || q.done || p.value.timestamp <= q.value.timestamp)) {
        const i = order[n++]
        await picture.add(p.value.clone({ timestamp: places[i], duration: lasts(i) }), pictureIs)
        p = await frames.next()
      } else if (sound && sounds && q && !q.done) {
        const timestamp = q.value.timestamp + (soundFrom - start) / 1000
        if (timestamp >= 0) await sound.add(q.value.clone({ timestamp }), soundIs)
        q = await sounds.next()
      }
    }
    await output.finalize()
    const [width, height] = await Promise.all([video.getDisplayWidth(), video.getDisplayHeight()])
    return { start, duration: places[last] + lasts(last), width, height }
  } finally {
    input.dispose()
  }
}

/** «+45.68234+013.75210/», as iPhones write where a video was filmed. */
function iso6709([lat, lon]: readonly [number, number]): string {
  const part = (v: number, digits: number) => `${v < 0 ? '-' : '+'}${Math.abs(v).toFixed(5).padStart(digits + 6, '0')}`
  return `${part(lat, 2)}${part(lon, 3)}/`
}

/** On a phone the share sheet saves the video to the photos; on a computer it is an ordinary download. */
export async function saveVideo(f: File) {
  if (isCoarsePointer() && navigator.canShare?.({ files: [f] })) {
    await navigator.share({ files: [f] }).catch(() => {})
    return
  }
  const url = URL.createObjectURL(f)
  const a = document.createElement('a')
  a.href = url
  a.download = f.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
