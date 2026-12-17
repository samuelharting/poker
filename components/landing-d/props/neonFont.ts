/**
 * A single-stroke font for bent-glass neon: every glyph is a few polylines a glass bender
 * could follow (cap height 1, baseline 0, x from 0 to `width`). Arcs are sampled densely;
 * sharp corners are rounded later, when the tube is built.
 */

export type Point = readonly [number, number]
export type Stroke = Point[]

export interface Glyph {
  width: number
  strokes: Stroke[]
}

const DEG = Math.PI / 180

/** Points on an elliptical arc from `from` to `to` degrees (counter-clockwise if to > from). */
function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number, steps?: number): Stroke {
  const count = steps ?? Math.max(6, Math.round(Math.abs(to - from) / 8))
  const points: Point[] = []
  for (let step = 0; step <= count; step += 1) {
    const angle = (from + ((to - from) * step) / count) * DEG
    points.push([cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry])
  }
  return points
}

const line = (...points: Point[]): Stroke => points
const join = (...parts: Stroke[]): Stroke => parts.flat()

export const NEON_GLYPHS: Record<string, Glyph> = {
  A: { width: 0.66, strokes: [line([0, 0], [0.33, 1], [0.66, 0]), line([0.12, 0.36], [0.54, 0.36])] },
  B: { width: 0.58, strokes: [join(line([0, 0.54], [0, 1], [0.3, 1]), arc(0.3, 0.77, 0.24, 0.23, 90, -90), line([0, 0.54], [0.32, 0.54]), arc(0.32, 0.27, 0.26, 0.27, 90, -90), line([0, 0], [0, 0.54]))] },
  C: { width: 0.62, strokes: [arc(0.4, 0.5, 0.4, 0.5, 48, 312)] },
  D: { width: 0.62, strokes: [join(line([0, 0], [0, 1], [0.2, 1]), arc(0.2, 0.5, 0.42, 0.5, 90, -90), line([0.2, 0], [0, 0]))] },
  E: { width: 0.52, strokes: [line([0.52, 1], [0, 1], [0, 0], [0.52, 0]), line([0, 0.52], [0.42, 0.52])] },
  F: { width: 0.5, strokes: [line([0.5, 1], [0, 1], [0, 0]), line([0, 0.52], [0.4, 0.52])] },
  G: { width: 0.7, strokes: [join(arc(0.42, 0.5, 0.42, 0.5, 50, 360), line([0.84, 0.46], [0.5, 0.46]))] },
  H: { width: 0.62, strokes: [line([0, 0], [0, 1]), line([0.62, 0], [0.62, 1]), line([0, 0.52], [0.62, 0.52])] },
  I: { width: 0.02, strokes: [line([0.01, 0], [0.01, 1])] },
  J: { width: 0.48, strokes: [join(line([0.48, 1], [0.48, 0.28]), arc(0.24, 0.28, 0.24, 0.28, 0, -180))] },
  K: { width: 0.56, strokes: [line([0, 0], [0, 1]), line([0.54, 1], [0, 0.42]), line([0.17, 0.59], [0.58, 0])] },
  L: { width: 0.48, strokes: [line([0, 1], [0, 0], [0.48, 0])] },
  M: { width: 0.78, strokes: [line([0, 0], [0, 1], [0.39, 0.32], [0.78, 1], [0.78, 0])] },
  N: { width: 0.62, strokes: [line([0, 0], [0, 1], [0.62, 0], [0.62, 1])] },
  O: { width: 0.84, strokes: [arc(0.42, 0.5, 0.42, 0.5, 90, 450, 48)] },
  P: { width: 0.54, strokes: [join(line([0, 0], [0, 1], [0.3, 1]), arc(0.3, 0.74, 0.24, 0.26, 90, -90), line([0.3, 0.48], [0, 0.48]))] },
  Q: { width: 0.86, strokes: [arc(0.42, 0.5, 0.42, 0.5, 90, 450, 48), line([0.5, 0.24], [0.88, -0.08])] },
  R: { width: 0.58, strokes: [join(line([0, 0], [0, 1], [0.3, 1]), arc(0.3, 0.74, 0.24, 0.26, 90, -90), line([0.3, 0.48], [0, 0.48])), line([0.28, 0.48], [0.6, 0])] },
  S: { width: 0.58, strokes: [join(arc(0.29, 0.75, 0.27, 0.25, 20, 270), arc(0.29, 0.25, 0.29, 0.25, 90, -160))] },
  T: { width: 0.6, strokes: [line([0, 1], [0.6, 1]), line([0.3, 1], [0.3, 0])] },
  U: { width: 0.6, strokes: [join(line([0, 1], [0, 0.3]), arc(0.3, 0.3, 0.3, 0.3, 180, 360), line([0.6, 0.3], [0.6, 1]))] },
  V: { width: 0.64, strokes: [line([0, 1], [0.32, 0], [0.64, 1])] },
  W: { width: 0.9, strokes: [line([0, 1], [0.22, 0], [0.45, 0.72], [0.68, 0], [0.9, 1])] },
  X: { width: 0.6, strokes: [line([0, 1], [0.6, 0]), line([0.6, 1], [0, 0])] },
  Y: { width: 0.62, strokes: [line([0, 1], [0.31, 0.5], [0.62, 1]), line([0.31, 0.5], [0.31, 0])] },
  Z: { width: 0.58, strokes: [line([0, 1], [0.58, 1], [0, 0], [0.58, 0])] },
  '0': { width: 0.6, strokes: [arc(0.3, 0.5, 0.3, 0.5, 90, 450, 44)] },
  '1': { width: 0.3, strokes: [line([0.02, 0.78], [0.26, 1], [0.26, 0])] },
  '2': { width: 0.6, strokes: [join(arc(0.3, 0.7, 0.29, 0.29, 160, -25), line([0.56, 0.58], [0, 0], [0.6, 0]))] },
  '3': { width: 0.56, strokes: [join(arc(0.27, 0.76, 0.26, 0.24, 155, -90), arc(0.27, 0.26, 0.29, 0.26, 90, -155))] },
  '4': { width: 0.62, strokes: [line([0.46, 0], [0.46, 1], [0, 0.32], [0.62, 0.32])] },
  '5': { width: 0.58, strokes: [join(line([0.54, 1], [0.08, 1], [0.04, 0.55]), arc(0.29, 0.31, 0.29, 0.31, 140, -150))] },
  '6': { width: 0.6, strokes: [join(line([0.48, 1], [0.08, 0.42]), arc(0.3, 0.3, 0.3, 0.3, 160, 520, 44))] },
  '7': { width: 0.58, strokes: [line([0, 1], [0.58, 1], [0.18, 0])] },
  '8': { width: 0.6, strokes: [arc(0.3, 0.76, 0.24, 0.24, 270, 630, 40), arc(0.3, 0.26, 0.3, 0.26, 90, 450, 44)] },
  '9': { width: 0.6, strokes: [join(arc(0.3, 0.7, 0.3, 0.3, -20, 340, 44), line([0.58, 0.6], [0.2, 0]))] },
  '!': { width: 0.04, strokes: [line([0.02, 1], [0.02, 0.28]), line([0.02, 0.06], [0.02, 0])] },
  '?': { width: 0.5, strokes: [join(arc(0.25, 0.74, 0.25, 0.25, 160, -60), line([0.37, 0.52], [0.25, 0.4], [0.25, 0.26])), line([0.25, 0.06], [0.25, 0])] },
  '.': { width: 0.04, strokes: [line([0.02, 0.06], [0.02, 0])] },
  ',': { width: 0.06, strokes: [line([0.05, 0.06], [0.0, -0.12])] },
  "'": { width: 0.04, strokes: [line([0.02, 1], [0.02, 0.76])] },
  '-': { width: 0.4, strokes: [line([0, 0.46], [0.4, 0.46])] },
  ':': { width: 0.04, strokes: [line([0.02, 0.66], [0.02, 0.6]), line([0.02, 0.06], [0.02, 0])] },
  '&': { width: 0.66, strokes: [join(line([0.66, 0]), line([0.12, 0.62]), arc(0.25, 0.8, 0.15, 0.2, 230, -50), line([0.08, 0.26]), arc(0.27, 0.22, 0.22, 0.22, 160, 320), line([0.62, 0.42]))] },
  '$': { width: 0.56, strokes: [join(arc(0.28, 0.73, 0.26, 0.21, 25, 270), arc(0.28, 0.3, 0.28, 0.22, 90, -155)), line([0.28, 1.08], [0.28, -0.08])] },
}

/** Advance between glyphs and the width of a space, in cap heights. */
export const NEON_TRACKING = 0.26
export const NEON_SPACE = 0.42
