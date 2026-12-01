/**
 * Procedural table sounds, rendered sample by sample into plain Float32Arrays.
 * Nothing here touches the Web Audio API, so it runs (and is unit-tested) in
 * node: the engine only wraps a rendered buffer in a source node and plays it.
 *
 * Every sound is seeded: the same seed gives the same samples, a different
 * seed gives a different take (pitch, timing and level spread), so repeated
 * bets never sound like one looped sample.
 */

export type TableSoundKind =
  | 'chip_single'
  | 'chips_bet'
  | 'chips_splash'
  | 'chips_shove'
  | 'chips_sweep'
  | 'chips_payout'
  | 'chip_riffle'
  | 'card_deal'
  | 'card_slide'
  | 'card_board'
  | 'card_fold'
  | 'card_flip'
  | 'card_peek'
  | 'card_settle'
  | 'shuffle'
  | 'check_tap'
  | 'cloth_rustle'
  | 'chair_creak'
  | 'glass_lift'
  | 'glass_set'
  | 'ice_clink'
  | 'fridge_kick'
  | 'ui_your_turn'
  | 'ui_timer_warning'
  | 'ui_win_small'
  | 'ui_win_big'

export const TABLE_SOUND_KINDS: readonly TableSoundKind[] = [
  'chip_single', 'chips_bet', 'chips_splash', 'chips_shove', 'chips_sweep', 'chips_payout', 'chip_riffle',
  'card_deal', 'card_slide', 'card_board', 'card_fold', 'card_flip', 'card_peek', 'card_settle', 'shuffle',
  'check_tap', 'cloth_rustle', 'chair_creak', 'glass_lift', 'glass_set', 'ice_clink', 'fridge_kick',
  'ui_your_turn', 'ui_timer_warning', 'ui_win_small', 'ui_win_big',
]

export interface TableSoundParams {
  /** Physical chips involved (the visual chip count, not the amount). */
  chips?: number
  /** 0..1: how hard the bet went in. */
  intensity?: number
  /** Length of the motion the sound follows (push, sweep, card flight), seconds. */
  seconds?: number
}

/**
 * Peak level of each sound before the master bus (linear, 1 = full scale).
 * These are the mix: every rendered sound is normalised to its level, so
 * retuning the balance is a matter of editing this table.
 */
export const TABLE_SOUND_LEVELS: Record<TableSoundKind, number> = {
  chip_single: 0.22,
  chips_bet: 0.25,
  chips_splash: 0.28,
  chips_shove: 0.32,
  chips_sweep: 0.22,
  chips_payout: 0.25,
  chip_riffle: 0.07,
  card_deal: 0.11,
  card_slide: 0.07,
  card_board: 0.15,
  card_fold: 0.1,
  card_flip: 0.13,
  card_peek: 0.05,
  card_settle: 0.06,
  shuffle: 0.06,
  check_tap: 0.17,
  cloth_rustle: 0.028,
  chair_creak: 0.03,
  glass_lift: 0.035,
  glass_set: 0.09,
  ice_clink: 0.045,
  fridge_kick: 0.04,
  ui_your_turn: 0.09,
  ui_timer_warning: 0.08,
  ui_win_small: 0.075,
  ui_win_big: 0.09,
}

// Shared motion constants the chip sounds are laid out against. They mirror the
// renderer (DesktopPokerRoom3D.tsx / tableWagerLayout.ts / dealerDeal.ts): the
// room passes the durations it varies, these are the fixed shares.
/** A tossed chip's time in the air (WAGER_TOSS_FLIGHT_SECONDS). */
export const SOUND_TOSS_FLIGHT_SECONDS = 0.4
/** Window a toss's chips leave the hand over (WAGER_TOSS_STAGGER_SECONDS). */
export const SOUND_TOSS_STAGGER_SECONDS = 0.3
/** Bounce, skid and rattle after a chip first lands (CHIP_SETTLE_SECONDS). */
export const SOUND_CHIP_SETTLE_SECONDS = 0.34
/** A pushed stack starts to slump this far through the push (WAGER_SLUMP_AT). */
export const SOUND_SLUMP_AT = 0.74
/** Share of a dealt card's time in the air (DEAL_TOUCHDOWN). */
export const SOUND_DEAL_TOUCHDOWN = 0.64
/** A board card slides face down, turns, and slaps flat (BOARD_TURN_SLIDE_END / BOARD_TURN_FLIP_END). */
export const SOUND_BOARD_SLIDE_END = 0.42
export const SOUND_BOARD_FLIP_END = 0.88

export type Rng = () => number

/** mulberry32: small, fast, good enough for audio jitter. */
export function createRng(seed: number): Rng {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TAU = Math.PI * 2

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** A damped sine starting at `at` seconds. `tau` is the 1/e decay time. */
function addTone(out: Float32Array, sr: number, at: number, hz: number, tau: number, gain: number, attack = 0.0006, glideTo = hz): void {
  const start = Math.max(0, Math.floor(at * sr))
  const length = Math.min(out.length - start, Math.ceil(tau * 7 * sr))
  if (length <= 0 || gain === 0) return
  const attackSamples = Math.max(1, attack * sr)
  let phase = 0
  for (let i = 0; i < length; i += 1) {
    const t = i / sr
    const p = i / length
    const f = hz + (glideTo - hz) * p
    phase += (TAU * f) / sr
    const env = Math.exp(-t / tau) * Math.min(1, i / attackSamples)
    out[start + i]! += Math.sin(phase) * env * gain
  }
}

type Envelope = (progress: number, seconds: number) => number

/**
 * White noise through a swept state-variable band-pass, shaped by `envelope`.
 * The whole airy / felt / cloth family is this with different bands.
 */
function addNoiseBand(
  out: Float32Array,
  sr: number,
  rng: Rng,
  at: number,
  seconds: number,
  fromHz: number,
  toHz: number,
  q: number,
  gain: number,
  envelope: Envelope
): void {
  const start = Math.max(0, Math.floor(at * sr))
  const length = Math.min(out.length - start, Math.ceil(seconds * sr))
  if (length <= 1 || gain === 0) return
  const damping = 1 / Math.max(0.3, q)
  // Keeps the filter stable at any sample rate, and its output level independent of the band.
  const maxF = (Math.sqrt(damping * damping + 4) - damping) * 0.9
  const ratio = Math.max(1e-3, toHz) / Math.max(1e-3, fromHz)
  let low = 0
  let band = 0
  for (let i = 0; i < length; i += 1) {
    const p = i / length
    const f = Math.min(maxF, 2 * Math.sin(Math.min(Math.PI / 2, (Math.PI * fromHz * Math.pow(ratio, p)) / sr)))
    const white = rng() * 2 - 1
    low += f * band
    const high = white - low - damping * band
    band += f * high
    out[start + i]! += band * (NOISE_BAND_RMS / Math.sqrt(f / (6 * damping))) * gain * envelope(p, i / sr)
  }
}

/** RMS of an addNoiseBand at gain 1 (its peaks then sit near 1). */
const NOISE_BAND_RMS = 0.3

const swell: Envelope = p => Math.sin(Math.PI * Math.min(1, p)) ** 1.5
const hit = (tau: number): Envelope => (_p, t) => Math.exp(-t / tau) * Math.min(1, t / 0.0008)
/** Fast in, then eased out to nothing by the end. */
const drag: Envelope = p => Math.min(1, p * 9) * (1 - p) ** 1.4

/**
 * One clay chip landing. A real composite chip is short and dull: a 1-2 ms
 * contact burst, then a few ringing modes between about 2.5 and 5 kHz that are
 * gone inside 10-20 ms, over a lower "clack" body. `felt` (0..1) is how much of
 * the hit is taken by the cloth instead of another chip: it dulls the ring and
 * adds a small low thud.
 */
export function addChipClick(out: Float32Array, sr: number, rng: Rng, at: number, gain: number, felt: number, pitch = 1): void {
  const f1 = (2600 + rng() * 1500) * pitch
  const f2 = Math.min(5400, f1 * (1.27 + rng() * 0.16))
  const body = f1 * (0.42 + rng() * 0.08)
  const ring = 1 - 0.55 * felt
  addTone(out, sr, at, f1, 0.0035 + rng() * 0.0035, gain * 0.62 * ring, 0.0002)
  addTone(out, sr, at, f2, 0.002 + rng() * 0.002, gain * 0.4 * ring, 0.0002)
  addTone(out, sr, at, body, 0.005 + rng() * 0.003, gain * 0.34, 0.0003)
  // Contact: a bright tick of noise, a millisecond or two long.
  addNoiseBand(out, sr, rng, at, 0.012, 3800 * pitch, 3000 * pitch, 0.7, gain * 0.9 * ring, hit(0.0016))
  if (felt > 0.05) addTone(out, sr, at, 150 + rng() * 90, 0.011, gain * 0.5 * felt, 0.001)
}

/** A chip that has landed: one or two smaller bounces as it rattles still. */
function addChipLanding(out: Float32Array, sr: number, rng: Rng, at: number, gain: number, felt: number): void {
  const pitch = 0.9 + rng() * 0.22
  addChipClick(out, sr, rng, at, gain, felt, pitch)
  const firstBounce = at + SOUND_CHIP_SETTLE_SECONDS * (0.4 + rng() * 0.1)
  addChipClick(out, sr, rng, firstBounce, gain * (0.26 + rng() * 0.14), felt * 0.8, pitch * 1.03)
  if (rng() < 0.6) addChipClick(out, sr, rng, firstBounce + 0.07 + rng() * 0.03, gain * 0.1, felt * 0.6, pitch * 1.05)
}

/** Felt being dragged across: a soft low hiss. */
function addFeltDrag(out: Float32Array, sr: number, rng: Rng, at: number, seconds: number, gain: number): void {
  addNoiseBand(out, sr, rng, at, seconds, 520 + rng() * 160, 900 + rng() * 300, 0.6, gain, drag)
}

/** A soft thump of something flat meeting the cloth. */
function addFeltTap(out: Float32Array, sr: number, rng: Rng, at: number, gain: number): void {
  addTone(out, sr, at, 170 + rng() * 60, 0.013, gain * 0.7, 0.0012, 110)
  addNoiseBand(out, sr, rng, at, 0.03, 1100, 700, 0.7, gain * 0.8, hit(0.006))
}

/** A struck wooden / marimba-ish note: fundamental plus a quick upper partial. */
function addWoodNote(out: Float32Array, sr: number, at: number, hz: number, tau: number, gain: number): void {
  addTone(out, sr, at, hz, tau, gain, 0.003)
  addTone(out, sr, at, hz * 3.98, tau * 0.16, gain * 0.16, 0.001)
  addTone(out, sr, at, hz * 2, tau * 0.5, gain * 0.08, 0.003)
}

function chipCount(params: TableSoundParams, fallback: number): number {
  return clamp(Math.round(params.chips ?? fallback), 1, 30)
}

interface Renderer {
  /** Seconds of buffer needed. */
  length: (params: TableSoundParams) => number
  render: (out: Float32Array, sr: number, rng: Rng, params: TableSoundParams) => void
}

const RENDERERS: Record<TableSoundKind, Renderer> = {
  chip_single: {
    length: () => 0.3,
    render: (out, sr, rng) => addChipLanding(out, sr, rng, 0.002, 1, 0.7),
  },
  // A few chips put down by hand: 2-6 clicks with uneven gaps and pitch.
  chips_bet: {
    length: () => 0.7,
    render: (out, sr, rng, params) => {
      const hits = clamp(2 + Math.round(chipCount(params, 3) / 3), 2, 6)
      let at = 0.002
      for (let index = 0; index < hits; index += 1) {
        addChipClick(out, sr, rng, at, 0.7 + rng() * 0.3, index === 0 ? 0.75 : 0.15 + rng() * 0.2, 0.9 + rng() * 0.22)
        at += 0.028 + rng() * 0.045
      }
      addChipClick(out, sr, rng, at + 0.04 + rng() * 0.05, 0.2, 0.3)
    },
  },
  // Thrown in (a flick): each chip arcs, lands on its own beat and rattles down.
  chips_splash: {
    length: () => SOUND_TOSS_FLIGHT_SECONDS + SOUND_TOSS_STAGGER_SECONDS + SOUND_CHIP_SETTLE_SECONDS + 0.2,
    render: (out, sr, rng, params) => {
      const thrown = chipCount(params, 5)
      const stagger = thrown > 1 ? Math.min(0.05, SOUND_TOSS_STAGGER_SECONDS / (thrown - 1)) : 0
      const heard = Math.min(thrown, 14)
      for (let index = 0; index < heard; index += 1) {
        // The visible chips land every `stagger`; past 14 the extra ones only thicken the tail.
        const order = thrown > heard ? (index * (thrown - 1)) / (heard - 1) : index
        const at = SOUND_TOSS_FLIGHT_SECONDS + order * stagger + (rng() - 0.5) * 0.012
        // The first chips hit bare felt, the later ones hit chips.
        const felt = index < 2 ? 0.8 : 0.1 + rng() * 0.3
        addChipLanding(out, sr, rng, at, (0.62 + rng() * 0.38) * (1 - index * 0.012), felt)
      }
    },
  },
  // Pushed in as a stack: the stack slides on the felt, ticking as it goes, then
  // stops and the top of it carries on and slumps (an all-in: `intensity` near 1).
  chips_shove: {
    length: params => (params.seconds ?? 0.66) + SOUND_CHIP_SETTLE_SECONDS + 0.25,
    render: (out, sr, rng, params) => {
      const seconds = params.seconds ?? 0.66
      const chips = chipCount(params, 12)
      const intensity = clamp(params.intensity ?? 0.5, 0, 1)
      const slumpAt = seconds * SOUND_SLUMP_AT
      addFeltDrag(out, sr, rng, 0.03, slumpAt + 0.06, 0.2 + chips * 0.004)
      // Chips in the moving stack chatter against each other.
      const chatter = Math.round(2 + chips * 0.35)
      for (let index = 0; index < chatter; index += 1) {
        addChipClick(out, sr, rng, 0.05 + rng() * (slumpAt - 0.06), 0.1 + rng() * 0.14, 0.1, 1 + rng() * 0.15)
      }
      // The slump: a burst that thins out and quietens as the pile comes to rest.
      const spill = Math.round(3 + chips * (0.45 + 0.35 * intensity))
      for (let index = 0; index < spill; index += 1) {
        const spread = rng()
        const at = slumpAt + spread * spread * SOUND_CHIP_SETTLE_SECONDS
        addChipClick(out, sr, rng, at, (0.45 + rng() * 0.55) * (1 - 0.6 * spread), 0.1 + rng() * 0.25, 0.9 + rng() * 0.22)
      }
      // The stack's foot stopping dead on the cloth (heavier for a real shove).
      addTone(out, sr, slumpAt, 95 + rng() * 25, 0.03, 0.18 + 0.3 * intensity, 0.003, 70)
    },
  },
  // Bets raked along the felt into the pot: a rolling rattle over a soft drag.
  chips_sweep: {
    length: params => (params.seconds ?? 0.55) + 0.3,
    render: (out, sr, rng, params) => {
      const seconds = params.seconds ?? 0.55
      const chips = chipCount(params, 8)
      addFeltDrag(out, sr, rng, 0, seconds, 0.22 + chips * 0.004)
      const clicks = Math.round(6 + chips * 0.8)
      for (let index = 0; index < clicks; index += 1) {
        // Busiest through the middle of the rake.
        const at = seconds * (0.08 + 0.84 * (rng() + rng()) * 0.5)
        addChipClick(out, sr, rng, at, 0.22 + rng() * 0.5, 0.1 + rng() * 0.2, 0.92 + rng() * 0.2)
      }
      // They run into the pile and stop.
      for (let index = 0; index < 3; index += 1) {
        addChipClick(out, sr, rng, seconds + index * (0.03 + rng() * 0.03), 0.7 - index * 0.2, 0.15, 0.95 + rng() * 0.1)
      }
    },
  },
  // The pot pushed across to the winner: a longer, fuller rake that ends on their stack.
  chips_payout: {
    length: params => (params.seconds ?? 0.87) + 0.4,
    render: (out, sr, rng, params) => {
      const seconds = params.seconds ?? 0.87
      const chips = chipCount(params, 14)
      addFeltDrag(out, sr, rng, 0, seconds, 0.25 + chips * 0.004)
      const clicks = Math.round(10 + chips * 0.9)
      for (let index = 0; index < clicks; index += 1) {
        const at = seconds * (0.05 + 0.9 * Math.pow(rng(), 0.8))
        addChipClick(out, sr, rng, at, 0.2 + rng() * 0.5, 0.1 + rng() * 0.25, 0.9 + rng() * 0.22)
      }
      for (let index = 0; index < 4; index += 1) {
        addChipClick(out, sr, rng, seconds + 0.02 + index * (0.035 + rng() * 0.03), 0.75 - index * 0.15, 0.1, 0.95 + rng() * 0.12)
      }
    },
  },
  // Two short stacks riffled together in one hand: a quick zip of clicks and a squaring clack.
  chip_riffle: {
    length: () => 0.62,
    render: (out, sr, rng) => {
      const clicks = 12 + Math.floor(rng() * 7)
      let at = 0.005
      let gap = 0.03 + rng() * 0.008
      for (let index = 0; index < clicks; index += 1) {
        addChipClick(out, sr, rng, at, 0.4 + rng() * 0.25, 0.05, (index % 2 === 0 ? 1 : 1.06) * (0.96 + rng() * 0.08))
        at += gap * (0.8 + rng() * 0.4)
        gap *= 0.955
      }
      addChipClick(out, sr, rng, at + 0.05 + rng() * 0.03, 0.95, 0.35, 0.92)
    },
  },
  // A pitched card: a short airy whoosh, a soft tap as it touches down, a hiss as it slides to rest.
  card_deal: {
    length: params => (params.seconds ?? 0.38) + 0.12,
    render: (out, sr, rng, params) => {
      const seconds = params.seconds ?? 0.38
      const touchdown = seconds * SOUND_DEAL_TOUCHDOWN
      addNoiseBand(out, sr, rng, 0, touchdown, 3400 + rng() * 800, 1700 + rng() * 300, 0.7, 0.42, swell)
      addFeltTap(out, sr, rng, touchdown, 0.5 + rng() * 0.2)
      addNoiseBand(out, sr, rng, touchdown, seconds - touchdown + 0.06, 1500, 800, 0.8, 0.55, drag)
    },
  },
  card_slide: {
    length: () => 0.26,
    render: (out, sr, rng) => {
      addNoiseBand(out, sr, rng, 0, 0.22, 1500 + rng() * 300, 760, 0.75, 1, drag)
    },
  },
  // A board card: slid out face down, turned over, and laid flat with a small slap.
  card_board: {
    length: params => (params.seconds ?? 0.62) + 0.14,
    render: (out, sr, rng, params) => {
      const seconds = params.seconds ?? 0.62
      const slideEnd = seconds * SOUND_BOARD_SLIDE_END
      const slap = seconds * SOUND_BOARD_FLIP_END
      addNoiseBand(out, sr, rng, 0, slideEnd + 0.04, 1500, 850, 0.8, 0.5, drag)
      addNoiseBand(out, sr, rng, slideEnd, slap - slideEnd, 2200, 3400, 0.7, 0.22, swell)
      // The slap: a sharp papery snap over a small thump.
      addNoiseBand(out, sr, rng, slap, 0.05, 2600 + rng() * 500, 1800, 0.9, 1.3, hit(0.005))
      addTone(out, sr, slap, 230 + rng() * 40, 0.014, 0.5, 0.001, 150)
    },
  },
  // Mucked: a low flat toss, a touch, and a skid across the cloth.
  card_fold: {
    length: params => (params.seconds ?? 0.47) + 0.1,
    render: (out, sr, rng, params) => {
      const seconds = params.seconds ?? 0.47
      const land = seconds * 0.5
      addNoiseBand(out, sr, rng, 0, land, 2900 + rng() * 500, 1500, 0.7, 0.4, swell)
      addFeltTap(out, sr, rng, land, 0.4)
      addNoiseBand(out, sr, rng, land, seconds - land + 0.06, 1700, 700, 0.8, 0.75, drag)
    },
  },
  // A card turned face up in the hand and snapped down (showdown reveal).
  card_flip: {
    length: () => 0.24,
    render: (out, sr, rng) => {
      addNoiseBand(out, sr, rng, 0, 0.09, 2000, 3600, 0.7, 0.25, swell)
      addNoiseBand(out, sr, rng, 0.09, 0.05, 2700 + rng() * 400, 1900, 0.9, 1.2, hit(0.005))
      addTone(out, sr, 0.09, 220 + rng() * 50, 0.013, 0.45, 0.001, 150)
    },
  },
  // Your own cards: the corner dragged up off the felt, and the faint snap of the bend.
  card_peek: {
    length: () => 0.3,
    render: (out, sr, rng) => {
      addNoiseBand(out, sr, rng, 0, 0.2, 900, 1900, 0.7, 1, swell)
      addNoiseBand(out, sr, rng, 0.13, 0.03, 3200, 2600, 1, 1.2, hit(0.003))
    },
  },
  card_settle: {
    length: () => 0.3,
    render: (out, sr, rng) => {
      addNoiseBand(out, sr, rng, 0, 0.14, 1700, 700, 0.75, 0.8, drag)
      addFeltTap(out, sr, rng, 0.12, 0.7)
    },
  },
  // Between hands: two riffles, a bridge, and the deck squared on the table.
  shuffle: {
    length: () => 2.5,
    render: (out, sr, rng) => {
      const riffle = (start: number, seconds: number, level: number) => {
        const ticks = Math.round(seconds * 85)
        for (let index = 0; index < ticks; index += 1) {
          const p = index / ticks
          const at = start + seconds * (p + (rng() - 0.5) * 0.012)
          // Card edges snapping past the thumbs: tiny bright ticks, quicker and louder toward the end.
          addNoiseBand(out, sr, rng, at, 0.012, 3600 + rng() * 1200, 2600, 0.8, level * (0.5 + 0.5 * p) * (0.6 + rng() * 0.4), hit(0.0018))
        }
        addFeltTap(out, sr, rng, start + seconds + 0.02, level * 0.5)
      }
      riffle(0.02, 0.42, 1)
      riffle(0.72, 0.4, 1)
      // The bridge: the same cards falling back together, softer and smoother.
      addNoiseBand(out, sr, rng, 1.36, 0.5, 2400, 1300, 0.6, 0.5, swell)
      const flutter = 46
      for (let index = 0; index < flutter; index += 1) {
        addNoiseBand(out, sr, rng, 1.38 + (index / flutter) * 0.46, 0.01, 3000 + rng() * 800, 2400, 0.8, 0.3 + rng() * 0.2, hit(0.0015))
      }
      // Squared up: two taps of the deck's edge on the felt.
      addFeltTap(out, sr, rng, 2.02, 0.9)
      addFeltTap(out, sr, rng, 2.16, 0.6)
    },
  },
  // Knuckles on the table: two muffled knocks.
  check_tap: {
    length: params => 0.24 + (params.seconds ?? 0.13),
    render: (out, sr, rng, params) => {
      const knock = (at: number, gain: number) => {
        addTone(out, sr, at, 150 + rng() * 25, 0.028, gain, 0.0015, 92)
        addTone(out, sr, at, 310 + rng() * 40, 0.012, gain * 0.35, 0.001)
        addNoiseBand(out, sr, rng, at, 0.03, 900, 500, 0.7, gain * 0.6, hit(0.005))
      }
      knock(0.003, 1)
      // `chips` is the number of knocks here (1 or 2), `seconds` the gap between them.
      if ((params.chips ?? 2) >= 2) knock(0.003 + (params.seconds ?? 0.115 + rng() * 0.03), 0.72)
    },
  },
  // Someone shifting in their clothes: soft mid noise that comes and goes.
  cloth_rustle: {
    length: () => 0.5,
    render: (out, sr, rng) => {
      const wobble = 5 + rng() * 6
      const phase = rng() * TAU
      addNoiseBand(out, sr, rng, 0, 0.45, 1400 + rng() * 500, 2300 + rng() * 600, 0.5, 1, (p, t) =>
        swell(p, t) * (0.55 + 0.45 * Math.sin(phase + t * wobble * TAU))
      )
    },
  },
  // A wooden chair taking weight: a low stick-slip groan through two narrow resonances.
  chair_creak: {
    length: () => 0.6,
    render: (out, sr, rng) => {
      const seconds = 0.3 + rng() * 0.22
      const length = Math.min(out.length, Math.floor(seconds * sr))
      const baseHz = 150 + rng() * 110
      const bend = 0.75 + rng() * 0.5
      const resonances = [620 + rng() * 240, 1350 + rng() * 500]
      const state = [0, 0, 0, 0]
      let phase = 0
      for (let i = 0; i < length; i += 1) {
        const p = i / length
        // The pitch drifts and jitters as the joint sticks and slips.
        const hz = baseHz * (1 + (bend - 1) * p) * (1 + (rng() - 0.5) * 0.06)
        phase += hz / sr
        if (phase >= 1) phase -= 1
        const pulse = phase < 0.12 ? 1 - phase / 0.12 : 0
        let sample = 0
        for (let r = 0; r < 2; r += 1) {
          const f = 2 * Math.sin((Math.PI * resonances[r]!) / sr)
          state[r * 2]! += f * state[r * 2 + 1]!
          const high = pulse - state[r * 2]! - 0.12 * state[r * 2 + 1]!
          state[r * 2 + 1]! += f * high
          sample += state[r * 2 + 1]! * (r === 0 ? 1 : 0.5)
        }
        out[i]! += sample * swell(p, 0)
      }
    },
  },
  // A glass picked up off the table: a faint ring as it leaves the wood.
  glass_lift: {
    length: () => 0.35,
    render: (out, sr, rng) => {
      addNoiseBand(out, sr, rng, 0, 0.08, 1800, 1200, 0.7, 0.6, drag)
      addTone(out, sr, 0.03, 2300 + rng() * 500, 0.05, 0.25, 0.002)
      addTone(out, sr, 0.03, 5200 + rng() * 800, 0.03, 0.1, 0.002)
    },
  },
  // A heavy glass set back down on wood: a thunk, then the glass ringing briefly.
  glass_set: {
    length: () => 0.5,
    render: (out, sr, rng) => {
      addTone(out, sr, 0.002, 135 + rng() * 30, 0.035, 1, 0.0015, 90)
      addNoiseBand(out, sr, rng, 0.002, 0.03, 1300, 700, 0.7, 0.6, hit(0.005))
      const ring = 1900 + rng() * 600
      addTone(out, sr, 0.004, ring, 0.07, 0.2, 0.001)
      addTone(out, sr, 0.004, ring * 2.32, 0.045, 0.1, 0.001)
      addTone(out, sr, 0.004, ring * 3.9, 0.025, 0.05, 0.001)
    },
  },
  // Ice knocking the inside of a glass.
  ice_clink: {
    length: () => 0.45,
    render: (out, sr, rng) => {
      const clinks = 2 + Math.floor(rng() * 2)
      let at = 0.004
      for (let index = 0; index < clinks; index += 1) {
        const hz = 3100 + rng() * 2200
        const gain = 1 - index * 0.25
        addTone(out, sr, at, hz, 0.028 + rng() * 0.02, gain * 0.6, 0.0004)
        addTone(out, sr, at, hz * 1.52, 0.016, gain * 0.3, 0.0004)
        addNoiseBand(out, sr, rng, at, 0.01, 5000, 4200, 0.8, gain * 0.5, hit(0.0012))
        at += 0.07 + rng() * 0.09
      }
    },
  },
  // The fridge compressor kicking in (or shuddering to a stop).
  fridge_kick: {
    length: () => 0.7,
    render: (out, sr, rng) => {
      addTone(out, sr, 0.004, 58, 0.11, 1, 0.004, 46)
      addTone(out, sr, 0.004, 118, 0.06, 0.4, 0.003)
      addNoiseBand(out, sr, rng, 0, 0.4, 420, 260, 0.9, 0.5, (_p, t) => Math.exp(-t / 0.09) * (0.6 + 0.4 * Math.sin(t * 46 * TAU)))
    },
  },
  // Your turn: the same rising two-note call as before, as soft struck wood.
  ui_your_turn: {
    length: () => 0.75,
    render: (out, sr) => {
      addWoodNote(out, sr, 0.004, 659.3, 0.11, 0.85)
      addWoodNote(out, sr, 0.135, 880, 0.14, 1)
    },
  },
  // Clock running out: two low dry knocks, falling.
  ui_timer_warning: {
    length: () => 0.55,
    render: (out, sr) => {
      addWoodNote(out, sr, 0.004, 440, 0.07, 1)
      addWoodNote(out, sr, 0.16, 392, 0.09, 0.9)
    },
  },
  // Won without a showdown: a short rising third.
  ui_win_small: {
    length: () => 0.9,
    render: (out, sr) => {
      addWoodNote(out, sr, 0.004, 440, 0.13, 0.85)
      addWoodNote(out, sr, 0.14, 554.4, 0.18, 1)
    },
  },
  // Showdown winner: the same three rising notes as before, warmer.
  ui_win_big: {
    length: () => 1.2,
    render: (out, sr) => {
      addWoodNote(out, sr, 0.004, 392, 0.13, 0.8)
      addWoodNote(out, sr, 0.135, 523.3, 0.16, 0.9)
      addWoodNote(out, sr, 0.295, 784, 0.22, 1)
    },
  },
}

/** Peak absolute sample. */
export function measurePeak(samples: Float32Array): number {
  let peak = 0
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.abs(samples[i]!)
    if (value > peak) peak = value
  }
  return peak
}

/** Scales to `level` peak and fades the last few milliseconds so a buffer never ends on a step. */
function finish(samples: Float32Array, sr: number, level: number): Float32Array {
  const peak = measurePeak(samples)
  const scale = peak > 1e-9 ? level / peak : 0
  const fade = Math.min(samples.length, Math.floor(sr * 0.004))
  for (let i = 0; i < samples.length; i += 1) {
    const tail = samples.length - 1 - i
    samples[i]! *= scale * (tail < fade ? tail / fade : 1)
  }
  return samples
}

/** How loud a take is, relative to its kind's level: bigger and harder bets are a little louder. */
export function getTableSoundLevel(kind: TableSoundKind, params: TableSoundParams = {}): number {
  const base = TABLE_SOUND_LEVELS[kind]
  if (!kind.startsWith('chips_')) return base
  const size = clamp((params.chips ?? 6) / 24, 0, 1)
  const intensity = clamp(params.intensity ?? 0.4, 0, 1)
  return base * (0.72 + 0.16 * size + 0.12 * intensity)
}

/** Renders one take of a sound (mono) at its mix level. */
export function renderTableSound(kind: TableSoundKind, sampleRate: number, seed: number, params: TableSoundParams = {}): Float32Array {
  const renderer = RENDERERS[kind]
  const seconds = clamp(renderer.length(params), 0.05, 4)
  const out = new Float32Array(Math.ceil(seconds * sampleRate))
  renderer.render(out, sampleRate, createRng(seed), params)
  return finish(out, sampleRate, getTableSoundLevel(kind, params))
}

export type AmbienceLoopKind = 'room_tone' | 'fridge_hum' | 'electric_buzz'

/** Seconds of each ambience loop: every partial below fits a whole number of cycles, so the loop is seamless. */
export const AMBIENCE_LOOP_SECONDS: Record<AmbienceLoopKind, number> = {
  room_tone: 4,
  fridge_hum: 4,
  electric_buzz: 2,
}

/**
 * Seamless ambience loops (peak-normalised to 1; the engine sets their very low gains).
 * - room_tone: the air of a closed basement, low rumble only.
 * - fridge_hum: mains hum (60 Hz and its harmonics, slowly beating) with a little compressor rattle.
 * - electric_buzz: the thin 120 Hz buzz of a neon transformer and a bare bulb.
 */
export function renderAmbienceLoop(kind: AmbienceLoopKind, sampleRate: number, seed = 0x51f15e): Float32Array {
  const seconds = AMBIENCE_LOOP_SECONDS[kind]
  const length = Math.floor(seconds * sampleRate)
  const out = new Float32Array(length)
  const rng = createRng(seed)
  if (kind === 'room_tone') {
    // Brown-ish noise, rendered past the end and cross-faded back onto the start.
    const overlap = Math.floor(sampleRate * 0.5)
    const raw = new Float32Array(length + overlap)
    let slow = 0
    let slower = 0
    for (let i = 0; i < raw.length; i += 1) {
      const white = rng() * 2 - 1
      slow += (white - slow) * 0.02
      slower += (slow - slower) * 0.004
      raw[i] = slow * 0.5 + slower * 2
    }
    for (let i = 0; i < length; i += 1) {
      const blend = i < overlap ? i / overlap : 1
      out[i] = raw[i]! * blend + (i < overlap ? raw[length + i]! * (1 - blend) : 0)
    }
  } else if (kind === 'fridge_hum') {
    // Pairs a quarter-hertz apart beat slowly, like a real motor against the mains.
    const partials: Array<[number, number]> = [
      [60, 1], [119.75, 0.55], [120.25, 0.5], [180, 0.3], [239.75, 0.16], [240.5, 0.14], [300, 0.07], [360, 0.05],
    ]
    for (let i = 0; i < length; i += 1) {
      const t = i / sampleRate
      let sample = 0
      for (const [hz, gain] of partials) sample += Math.sin(TAU * hz * t) * gain
      out[i] = sample
    }
    // Compressor rattle: a narrow band of noise, pulsing with the motor.
    const rattle = new Float32Array(length)
    addNoiseBand(rattle, sampleRate, rng, 0, seconds, 480, 480, 2.5, 1, (_p, t) => 0.7 + 0.3 * Math.sin(TAU * 29.5 * t))
    const fade = Math.floor(sampleRate * 0.25)
    for (let i = 0; i < length; i += 1) {
      const edge = Math.min(1, i / fade, (length - 1 - i) / fade)
      out[i]! += rattle[i]! * 0.5 * (0.35 + 0.65 * edge)
    }
  } else {
    for (let i = 0; i < length; i += 1) {
      const t = i / sampleRate
      let sample = 0
      // Odd-heavy harmonics of 120 Hz: thin and nasal, no real bass.
      for (let harmonic = 2; harmonic <= 14; harmonic += 1) {
        const weight = (harmonic % 2 === 1 ? 1 : 0.45) / Math.pow(harmonic, 0.9)
        sample += Math.sin(TAU * 120 * harmonic * t + harmonic * 1.7) * weight
      }
      // A slow uneven flutter (whole cycles per loop).
      out[i] = sample * (0.82 + 0.12 * Math.sin(TAU * 1 * t) + 0.06 * Math.sin(TAU * 7.5 * t))
    }
  }
  const peak = measurePeak(out)
  if (peak > 0) for (let i = 0; i < length; i += 1) out[i]! /= peak
  return out
}

/** Reverb length in seconds: a small hard room, over quickly. */
export const ROOM_IMPULSE_SECONDS = 0.42

/**
 * A generated impulse response for a small basement: a few close early
 * reflections (low ceiling, near walls), then a short dense tail that loses
 * its top end fast and keeps a boxy low-mid. Two decorrelated channels.
 */
export function renderRoomImpulse(sampleRate: number, seed = 0xba5e): [Float32Array, Float32Array] {
  const length = Math.floor(ROOM_IMPULSE_SECONDS * sampleRate)
  const channels: [Float32Array, Float32Array] = [new Float32Array(length), new Float32Array(length)]
  const reflections = [0.0061, 0.0093, 0.0142, 0.0187, 0.0251, 0.0312]
  channels.forEach((data, channel) => {
    const rng = createRng(seed + channel * 7919)
    let dark = 0
    let boxLow = 0
    let boxBand = 0
    const boxF = 2 * Math.sin((Math.PI * 380) / sampleRate)
    for (let i = 0; i < length; i += 1) {
      const t = i / sampleRate
      const white = rng() * 2 - 1
      // The tail darkens as it decays.
      const cutoff = 0.5 * Math.exp(-t / 0.12) + 0.06
      dark += (white - dark) * cutoff
      boxLow += boxF * boxBand
      boxBand += boxF * (white - boxLow - 0.7 * boxBand)
      const build = Math.min(1, t / 0.012)
      data[i] = (dark + boxBand * 0.5) * Math.exp(-t / 0.075) * build
    }
    reflections.forEach((seconds, index) => {
      const at = Math.floor((seconds + (channel === 0 ? 0 : 0.0011) * (index % 2 === 0 ? 1 : -1)) * sampleRate)
      if (at < length) data[at]! += (index % 2 === 0 ? 1 : -1) * 0.75 * Math.pow(0.82, index)
    })
    // Unit energy, so the wet level is set by the send alone.
    let energy = 0
    for (let i = 0; i < length; i += 1) energy += data[i]! * data[i]!
    const scale = energy > 0 ? 1 / Math.sqrt(energy) : 0
    for (let i = 0; i < length; i += 1) data[i]! *= scale
  })
  return channels
}
