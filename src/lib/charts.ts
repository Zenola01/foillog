import type { EChartsCoreOption } from 'echarts/core'
import type { ThemeColors } from './theme'
import type { PolarBin, Track } from './types'
import { fmtClockDuration, fmtNum, fmtTime, fmtTimeSec, SPEED_SHORT, toUnit, type SpeedUnit } from './units'

// ECharts options. Marks follow the data-viz spec: 2px lines with a 10% area wash, solid
// hairline grid, one y-axis per chart, values leading in tooltips with a line key per series.

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

export function alpha(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return hex
  const v = parseInt(m[1], 16)
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`
}

/** Solid colour `t` of the way from hex colour `a` to `b` (both #rrggbb; otherwise `a`). */
export function mix(a: string, b: string, t: number): string {
  const ma = /^#?([0-9a-f]{6})$/i.exec(a.trim())
  const mb = /^#?([0-9a-f]{6})$/i.exec(b.trim())
  if (!ma || !mb) return a
  const va = parseInt(ma[1], 16)
  const vb = parseInt(mb[1], 16)
  const ch = (shift: number) => Math.round(((va >> shift) & 255) * (1 - t) + ((vb >> shift) & 255) * t)
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`
}

const lineKey = (color: string) =>
  `<span style="display:inline-block;width:14px;height:3px;border-radius:2px;background:${color};vertical-align:middle;margin-right:6px"></span>`

function tooltipBase(c: ThemeColors) {
  return {
    confine: true,
    backgroundColor: c.surface,
    borderColor: c.border,
    borderWidth: 1,
    padding: [6, 10],
    textStyle: { color: c.ink, fontSize: 13 },
    extraCssText: 'box-shadow:0 4px 18px rgba(0,0,0,.14);border-radius:10px;',
  }
}

function timeAxis(c: ThemeColors, relative: boolean) {
  return {
    type: relative ? 'value' : 'time',
    min: 'dataMin',
    max: 'dataMax',
    axisLine: { lineStyle: { color: c.axis } },
    axisTick: { show: false },
    axisLabel: {
      color: c.muted,
      hideOverlap: true,
      // An axis without data asks for labels at NaN.
      formatter: (v: number) => (!Number.isFinite(v) ? '' : relative ? fmtClockDuration(v / 1000) : fmtTime(v)),
    },
    splitLine: { show: false },
  }
}

function valueAxis(c: ThemeColors, name: string, extra: object = {}) {
  return {
    type: 'value',
    name,
    nameGap: 10,
    nameTextStyle: { color: c.muted, align: 'left' },
    axisLabel: { color: c.muted },
    splitLine: { lineStyle: { color: c.grid, width: 1, type: 'solid' } },
    ...extra,
  }
}

function zoom(c: ThemeColors, coarse: boolean, relative: boolean) {
  const slider = {
    type: 'slider',
    filterMode: 'none',
    height: 26,
    bottom: 8,
    borderColor: c.border,
    backgroundColor: 'transparent',
    fillerColor: alpha(c.accent, 0.12),
    dataBackground: { lineStyle: { color: c.axis, width: 1 }, areaStyle: { color: c.grid, opacity: 0.7 } },
    selectedDataBackground: { lineStyle: { color: c.accent, width: 1 }, areaStyle: { color: c.accent, opacity: 0.18 } },
    handleStyle: { color: c.surface, borderColor: c.muted },
    moveHandleStyle: { color: c.grid },
    emphasis: { handleStyle: { borderColor: c.ink2 } },
    textStyle: { color: c.muted },
    labelFormatter: (v: number) => (relative ? fmtClockDuration(v / 1000) : fmtTime(v)),
    brushSelect: false,
  }
  // On touch screens only the slider zooms, so a finger on the plot still scrolls the page.
  return coarse ? [slider] : [{ type: 'inside', filterMode: 'none', zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false }, slider]
}

/** A polar line; `dashed` marks a reference (the best so far) behind the session's own line. */
export interface PolarLine {
  name: string
  color: string
  bins: (PolarBin & { note?: string })[]
  dashed?: boolean
}

/**
 * Polar: speed (90th percentile) against true wind angle, wind from the top, starboard tack on
 * the right and port on the left. Each tack is its own line so the no-go zone stays open.
 */
export function polarOption(sessions: PolarLine[], unit: SpeedUnit, c: ThemeColors): EChartsCoreOption {
  const u = SPEED_SHORT[unit]
  const series = sessions.flatMap((s) =>
    (['S', 'P'] as const).map((side) => ({
      type: 'line',
      name: s.name,
      coordinateSystem: 'polar',
      z: s.dashed ? 1 : 2,
      showSymbol: true,
      symbolSize: s.dashed ? 5 : 6,
      lineStyle: { width: 2, color: s.color, type: s.dashed ? 'dashed' : 'solid' },
      // Hollow markers on a reference line: told apart by more than its colour.
      itemStyle: s.dashed ? { color: c.surface, borderColor: s.color, borderWidth: 1.5 } : { color: s.color, borderColor: c.surface, borderWidth: 2 },
      emphasis: { disabled: true },
      data: s.bins
        .filter((b) => (side === 'S' ? b.twa > 0 : b.twa < 0))
        .sort((x, y) => Math.abs(x.twa) - Math.abs(y.twa))
        .map((b) => ({ value: [Math.round(toUnit(b.speed, unit) * 10) / 10, b.twa >= 0 ? b.twa : 360 + b.twa], twa: b.twa, note: b.note })),
    })),
  )
  return {
    animation: false,
    legend:
      sessions.length > 1
        ? {
            top: 0,
            left: 'center',
            // The default key draws each line with its marker: a reference reads dashed and hollow.
            itemWidth: 22,
            itemHeight: 8,
            textStyle: { color: c.ink2 },
          }
        : undefined,
    polar: { radius: '74%', center: ['50%', sessions.length > 1 ? '56%' : '52%'] },
    angleAxis: {
      type: 'value',
      min: 0,
      max: 360,
      startAngle: 90,
      clockwise: true,
      interval: 30,
      axisLine: { lineStyle: { color: c.axis } },
      axisTick: { show: false },
      axisLabel: { color: c.muted, formatter: (v: number) => `${v <= 180 ? v : 360 - v}°` },
      splitLine: { lineStyle: { color: c.grid } },
    },
    radiusAxis: {
      type: 'value',
      min: 0,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: c.muted, fontSize: 10 },
      splitLine: { lineStyle: { color: c.grid } },
    },
    tooltip: {
      ...tooltipBase(c),
      trigger: 'item',
      formatter: (p: { seriesName: string; color: string; data: { value: [number, number]; twa: number; note?: string } }) =>
        `${sessions.length > 1 ? lineKey(sessions.find((s) => s.name === p.seriesName)?.color ?? p.color) : ''}<b style="font-size:15px">${fmtNum(p.data.value[0])} ${u}</b><br><span style="color:${c.ink2}">${Math.abs(
          Math.round(p.data.twa),
        )}° dal vento, mure a ${p.data.twa >= 0 ? 'dritta' : 'sinistra'}${sessions.length > 1 ? `, ${esc(p.seriesName)}` : ''}${p.data.note ? `, ${esc(p.data.note)}` : ''}</span>`,
    },
    series,
  }
}

/** One manoeuvre in a chart aligned on the passage through the wind: [seconds from it, value]. */
export interface ManeuverLine {
  id: number
  /** Shown in the tooltip. */
  name: string
  color: string
  /** A manoeuvre that touched the water. */
  dashed: boolean
  /** The one being read: drawn thicker, on top, and the one the tooltip speaks of. */
  focus: boolean
  data: [number, number | null][]
}

/** Manoeuvres overlaid in time, centred on the passage through the wind. */
export function maneuverOption(p: { lines: ManeuverLine[]; seconds: number; unit: string; digits?: number; yMin?: number; c: ThemeColors }): EChartsCoreOption {
  const { lines, c } = p
  const focus = lines.find((l) => l.focus)
  return {
    animation: false,
    grid: { left: 38, right: 12, top: 12, bottom: 24 },
    xAxis: {
      type: 'value',
      min: -p.seconds,
      max: p.seconds,
      axisLine: { lineStyle: { color: c.axis } },
      axisTick: { show: false },
      axisLabel: { color: c.muted, hideOverlap: true, formatter: (v: number) => `${v > 0 ? '+' : ''}${v} s` },
      splitLine: { show: false },
    },
    yAxis: valueAxis(c, '', { scale: true, min: p.yMin }),
    tooltip: {
      ...tooltipBase(c),
      trigger: 'axis',
      axisPointer: { type: 'line', lineStyle: { color: c.axis } },
      formatter: (ps: { seriesId?: string; value: [number, number | null] }[]) => {
        const q = ps.find((x) => x.seriesId === String(focus?.id))
        if (!q || q.value[1] == null) return ''
        return `<b style="font-size:15px">${fmtNum(q.value[1], p.digits ?? 0)} ${esc(p.unit)}</b><br><span style="color:${c.ink2}">${q.value[0] > 0 ? '+' : ''}${fmtNum(q.value[0], 1)} s, ${esc(focus!.name)}</span>`
      },
    },
    series: lines
      .slice()
      .sort((a, b) => Number(a.focus) - Number(b.focus))
      .map((l, k) => ({
        type: 'line',
        id: String(l.id),
        name: l.name,
        data: l.data,
        showSymbol: false,
        triggerLineEvent: true,
        // The more lines, the fainter: the one being read must stand out of the bundle.
        lineStyle: { color: l.color, width: l.focus ? 2.5 : 1.2, type: l.dashed ? 'dashed' : 'solid', opacity: l.focus ? 1 : lines.length > 15 ? 0.4 : 0.75 },
        itemStyle: { color: l.color },
        emphasis: { disabled: true },
        // The passage through the wind.
        markLine:
          k === 0 ? { silent: true, symbol: 'none', animation: false, label: { show: false }, lineStyle: { color: c.axis, type: 'dashed', width: 1 }, data: [{ xAxis: 0 }] } : undefined,
      })),
  }
}

/** Speed of several sessions on a shared clock (time of day, or time since each start). */
export function compareSpeedOption(
  sessions: { name: string; color: string; tr: Track; offset: number }[],
  unit: SpeedUnit,
  c: ThemeColors,
  relative: boolean,
  coarse: boolean,
): EChartsCoreOption {
  const u = SPEED_SHORT[unit]
  return {
    animation: false,
    legend: { top: 0, left: 0, icon: 'roundRect', itemWidth: 14, itemHeight: 3, textStyle: { color: c.ink2 } },
    grid: { left: 42, right: 14, top: 34, bottom: 62 },
    tooltip: {
      ...tooltipBase(c),
      trigger: 'axis',
      axisPointer: { type: 'line', lineStyle: { color: c.muted, width: 1 } },
      formatter: (ps: { seriesName: string; color: string; value: [number, number | null] }[]) =>
        `<span style="color:${c.ink2}">${relative ? fmtClockDuration(ps[0].value[0] / 1000) : fmtTimeSec(ps[0].value[0])}</span><br>` +
        ps
          .filter((s) => s.value[1] != null)
          .map((s) => `${lineKey(s.color)}<b>${fmtNum(s.value[1]!)} ${u}</b> <span style="color:${c.ink2}">${esc(s.seriesName)}</span>`)
          .join('<br>'),
    },
    xAxis: timeAxis(c, relative),
    yAxis: valueAxis(c, u, { min: 0 }),
    dataZoom: zoom(c, coarse, relative),
    series: sessions.map((s) => {
      const data: [number, number | null][] = []
      const step = Math.max(1, Math.floor(s.tr.t.length / 6000))
      for (let i = 0; i < s.tr.t.length; i += step) {
        if (s.tr.gap[i]) data.push([s.tr.t[i] + s.offset - 1, null])
        data.push([s.tr.t[i] + s.offset, Math.round(toUnit(s.tr.spd[i], unit) * 10) / 10])
      }
      return {
        type: 'line',
        name: s.name,
        data,
        showSymbol: false,
        sampling: 'lttb',
        lineStyle: { width: 2, color: s.color },
        itemStyle: { color: s.color },
        emphasis: { disabled: true },
      }
    }),
  }
}

/** Best 10 s speed of each session over the season: one series, so no legend. */
/** A line of numbers over the sessions: when, the value (m/s) and the wind typed in for that session (m/s). */
export interface ProgressLine {
  name: string
  color: string
  points: { t: number; v: number; wind: number | null }[]
}

/** Several numbers over the sessions, a line each with its legend; the tooltip says the wind of that day. */
export function progressLinesOption(lines: ProgressLine[], unit: SpeedUnit, c: ThemeColors): EChartsCoreOption {
  const u = SPEED_SHORT[unit]
  const windOf = (ms: number) => `${fmtNum(Math.round(toUnit(ms, unit) * 10) / 10)} ${u}`
  return {
    animation: false,
    grid: { left: 42, right: 16, top: 34, bottom: 30 },
    legend: { top: 0, left: 4, icon: 'roundRect', itemWidth: 16, itemHeight: 3, itemGap: 16, textStyle: { color: c.ink2, fontSize: 13 } },
    tooltip: {
      ...tooltipBase(c),
      trigger: 'item',
      formatter: (p: { seriesName: string; value: [number, number, number | null] }) =>
        `<b style="font-size:15px">${fmtNum(p.value[1])} ${u}</b> ${p.seriesName.toLowerCase()}<br><span style="color:${c.ink2}">${new Date(p.value[0]).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' })}${p.value[2] != null ? `, vento ${windOf(p.value[2])}` : ''}</span>`,
    },
    xAxis: {
      type: 'time',
      axisLine: { lineStyle: { color: c.axis } },
      axisTick: { show: false },
      axisLabel: { color: c.muted, hideOverlap: true },
      splitLine: { show: false },
    },
    yAxis: valueAxis(c, u, { scale: true }),
    series: lines.map((l) => ({
      type: 'line',
      name: l.name,
      data: l.points.map((p) => [p.t, Math.round(toUnit(p.v, unit) * 10) / 10, p.wind]),
      showSymbol: true,
      symbolSize: 7,
      lineStyle: { width: 2, color: l.color },
      itemStyle: { color: l.color, borderColor: c.surface, borderWidth: 2 },
      emphasis: { scale: 1.3 },
    })),
  }
}

/**
 * Scores session by session (1–100), with the trend through them as a dashed line from the first
 * session to the last; the tooltip says the day and its wind.
 */
export function scoreTrendOption(
  points: { t: number; v: number; wind: number | null }[],
  trend: { from: number; to: number } | null,
  color: string,
  unit: SpeedUnit,
  c: ThemeColors,
): EChartsCoreOption {
  const u = SPEED_SHORT[unit]
  const day = (t: number) => new Date(t).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' })
  return {
    animation: false,
    grid: { left: 36, right: 16, top: 14, bottom: 30 },
    tooltip: {
      ...tooltipBase(c),
      trigger: 'item',
      formatter: (p: { value: [number, number, number | null] }) =>
        `<b style="font-size:15px">${p.value[1]}</b> punti<br><span style="color:${c.ink2}">${day(p.value[0])}${p.value[2] != null ? `, vento ${fmtNum(Math.round(toUnit(p.value[2], unit) * 10) / 10)} ${u}` : ''}</span>`,
    },
    xAxis: {
      type: 'time',
      axisLine: { lineStyle: { color: c.axis } },
      axisTick: { show: false },
      axisLabel: { color: c.muted, hideOverlap: true },
      splitLine: { show: false },
    },
    // Close round the scores, in tens, never past 0 or 100.
    yAxis: valueAxis(c, '', {
      min: (v: { min: number }) => Math.max(0, Math.floor((v.min - 5) / 10) * 10),
      max: (v: { max: number }) => Math.min(100, Math.ceil((v.max + 5) / 10) * 10),
      minInterval: 5,
    }),
    series: [
      {
        type: 'line',
        data: points.map((p) => [p.t, p.v, p.wind]),
        showSymbol: true,
        symbolSize: 8,
        lineStyle: { width: 2, color },
        itemStyle: { color, borderColor: c.surface, borderWidth: 2 },
        emphasis: { scale: 1.3 },
        z: 3,
      },
      ...(trend && points.length > 1
        ? [
            {
              type: 'line',
              data: [
                [points[0].t, Math.round(trend.from * 10) / 10],
                [points[points.length - 1].t, Math.round(trend.to * 10) / 10],
              ],
              showSymbol: false,
              silent: true,
              tooltip: { show: false },
              lineStyle: { width: 2, type: [6, 4], color: c.ink2 },
              z: 2,
            },
          ]
        : []),
    ],
  }
}

export function progressOption(points: { t: number; v: number }[], unit: SpeedUnit, c: ThemeColors): EChartsCoreOption {
  const u = SPEED_SHORT[unit]
  return {
    animation: false,
    grid: { left: 42, right: 16, top: 26, bottom: 30 },
    tooltip: {
      ...tooltipBase(c),
      trigger: 'item',
      formatter: (p: { value: [number, number] }) =>
        `<b style="font-size:15px">${fmtNum(p.value[1])} ${u}</b><br><span style="color:${c.ink2}">${new Date(p.value[0]).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' })}</span>`,
    },
    xAxis: {
      type: 'time',
      axisLine: { lineStyle: { color: c.axis } },
      axisTick: { show: false },
      axisLabel: { color: c.muted, hideOverlap: true },
      splitLine: { show: false },
    },
    yAxis: valueAxis(c, u, { scale: true }),
    series: [
      {
        type: 'line',
        data: points.map((p) => [p.t, Math.round(toUnit(p.v, unit) * 10) / 10]),
        showSymbol: true,
        symbolSize: 8,
        lineStyle: { width: 2, color: c.accent },
        itemStyle: { color: c.accent, borderColor: c.surface, borderWidth: 2 },
        emphasis: { scale: 1.3 },
      },
    ],
  }
}
