import { afterEach, describe, expect, it } from 'vitest'
import type { PokerSoundCueKind } from '@/lib/poker/soundscape'
import {
  BODY_CREAK_POSTURE_DELTA,
  claimTableSoundRoom,
  emitDrinkSound,
  emitHoleDealSound,
  emitSeatActionSound,
  emitSweepSound,
  emitTableSound,
  emitWagerSound,
  getTableSoundRoomTheme,
  isTableSoundRoomActive,
  noteSeatBody,
  resetTableSoundBus,
  subscribeTableSound,
} from '@/lib/audio/tableSoundBus'
import { SOFT_CLIP_CEILING, SOFT_CLIP_KNEE, createSoftClipCurve } from '@/lib/audio/tableSoundEngine'
import {
  MAX_TABLE_VOICES,
  PAN_WIDTH,
  admitTableVoice,
  getAmbienceMode,
  getFridgePhaseSeconds,
  getRelativeSoundSeat,
  getSeatSoundPosition,
  getTableSoundPriority,
  getTableSoundSpatial,
  isHandJustOver,
  isRoomVoicedCue,
  planBetBodySound,
  planCueSounds,
} from '@/lib/audio/tableSoundPlan'
import {
  AMBIENCE_LOOP_SECONDS,
  SOUND_SLUMP_AT,
  SOUND_TOSS_FLIGHT_SECONDS,
  TABLE_SOUND_KINDS,
  TABLE_SOUND_LEVELS,
  getTableSoundLevel,
  measurePeak,
  renderAmbienceLoop,
  renderRoomImpulse,
  renderTableSound,
} from '@/lib/audio/tableSoundSynth'

const SR = 48_000

/** Energy of `samples` at `hz` (Goertzel), over the whole buffer. */
function energyAt(samples: Float32Array, hz: number): number {
  const w = (2 * Math.PI * hz) / SR
  const coefficient = 2 * Math.cos(w)
  let s1 = 0
  let s2 = 0
  for (let i = 0; i < samples.length; i += 1) {
    const s0 = samples[i]! + coefficient * s1 - s2
    s2 = s1
    s1 = s0
  }
  return s1 * s1 + s2 * s2 - coefficient * s1 * s2
}

function bandEnergy(samples: Float32Array, fromHz: number, toHz: number, step = 100): number {
  let total = 0
  for (let hz = fromHz; hz <= toHz; hz += step) total += energyAt(samples, hz)
  return total
}

/** RMS of the stretch [from, to) seconds. */
function rms(samples: Float32Array, from: number, to: number): number {
  const start = Math.floor(from * SR)
  const end = Math.min(samples.length, Math.floor(to * SR))
  let sum = 0
  for (let i = start; i < end; i += 1) sum += samples[i]! * samples[i]!
  return Math.sqrt(sum / Math.max(1, end - start))
}

afterEach(() => resetTableSoundBus())

describe('table sound synthesis', () => {
  it('renders every sound finite, audible, at its mix level and ending in silence', () => {
    for (const kind of TABLE_SOUND_KINDS) {
      const samples = renderTableSound(kind, SR, 7)
      expect(samples.length, kind).toBeGreaterThan(SR * 0.05)
      expect(samples.length, kind).toBeLessThanOrEqual(SR * 4)
      expect(samples.every(Number.isFinite), kind).toBe(true)
      const peak = measurePeak(samples)
      expect(peak, kind).toBeGreaterThan(0.015)
      expect(peak, kind).toBeLessThanOrEqual(getTableSoundLevel(kind) + 1e-6)
      expect(peak, kind).toBeLessThanOrEqual(0.35)
      expect(Math.abs(samples[samples.length - 1]!), kind).toBeLessThan(1e-6)
    }
  })

  it('has a level for every sound and scales chip sounds with the size and force of the bet', () => {
    expect(Object.keys(TABLE_SOUND_LEVELS).sort()).toEqual([...TABLE_SOUND_KINDS].sort())
    const small = getTableSoundLevel('chips_shove', { chips: 3, intensity: 0.1 })
    const big = getTableSoundLevel('chips_shove', { chips: 30, intensity: 1 })
    expect(big).toBeGreaterThan(small)
    expect(big).toBeLessThanOrEqual(TABLE_SOUND_LEVELS.chips_shove + 1e-9)
    expect(getTableSoundLevel('card_deal', { chips: 30, intensity: 1 })).toBe(TABLE_SOUND_LEVELS.card_deal)
  })

  it('is repeatable for one seed and different for the next', () => {
    const first = renderTableSound('chips_bet', SR, 42, { chips: 6 })
    const again = renderTableSound('chips_bet', SR, 42, { chips: 6 })
    const other = renderTableSound('chips_bet', SR, 43, { chips: 6 })
    expect(Array.from(again)).toEqual(Array.from(first))
    let different = 0
    for (let i = 0; i < first.length; i += 1) if (Math.abs(first[i]! - other[i]!) > 1e-4) different += 1
    expect(different).toBeGreaterThan(first.length * 0.05)
  })

  it('rings a clay chip in the 2.5-5.5 kHz band and lets it die within a few tens of milliseconds', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const click = renderTableSound('chip_single', SR, seed).subarray(0, Math.floor(SR * 0.05))
      const ring = bandEnergy(click, 2500, 5500)
      expect(ring, `seed ${seed}`).toBeGreaterThan(bandEnergy(click, 6500, 9500) * 3)
      expect(ring, `seed ${seed}`).toBeGreaterThan(bandEnergy(click, 400, 1000) * 1.5)
    }
    const whole = renderTableSound('chip_single', SR, 9)
    // The first hit is over long before its first bounce.
    expect(rms(whole, 0.05, 0.1)).toBeLessThan(rms(whole, 0, 0.02) * 0.05)
  })

  it('lands tossed chips when the visible chips land, not when they leave the hand', () => {
    const splash = renderTableSound('chips_splash', SR, 11, { chips: 8 })
    expect(rms(splash, 0, SOUND_TOSS_FLIGHT_SECONDS - 0.03)).toBeLessThan(1e-5)
    expect(rms(splash, SOUND_TOSS_FLIGHT_SECONDS - 0.01, SOUND_TOSS_FLIGHT_SECONDS + 0.2)).toBeGreaterThan(0.01)
  })

  it('puts a shoved stack\'s clatter where the stack stops and slumps', () => {
    const seconds = 0.6
    const shove = renderTableSound('chips_shove', SR, 5, { chips: 24, intensity: 1, seconds })
    const slumpAt = seconds * SOUND_SLUMP_AT
    const slide = rms(shove, 0.05, slumpAt - 0.02)
    const slump = rms(shove, slumpAt, slumpAt + 0.12)
    expect(slide).toBeGreaterThan(0)
    expect(slump).toBeGreaterThan(slide * 2)
    // A longer push is a longer sound.
    expect(renderTableSound('chips_shove', SR, 5, { seconds: 0.9 }).length).toBeGreaterThan(shove.length)
  })

  it('keeps a dealt card airy until it touches down', () => {
    const deal = renderTableSound('card_deal', SR, 3, { seconds: 0.5 })
    const inAir = deal.subarray(0, Math.floor(SR * 0.3))
    expect(bandEnergy(inAir, 1500, 4000, 250)).toBeGreaterThan(bandEnergy(inAir, 100, 400, 50) * 2)
    // The tap on the felt is the low thump.
    const touchdown = deal.subarray(Math.floor(SR * 0.32), Math.floor(SR * 0.36))
    expect(bandEnergy(touchdown, 100, 400, 50)).toBeGreaterThan(bandEnergy(inAir.subarray(0, touchdown.length), 100, 400, 50) * 4)
  })

  it('builds seamless ambience loops', () => {
    for (const kind of ['room_tone', 'fridge_hum', 'electric_buzz'] as const) {
      const loop = renderAmbienceLoop(kind, SR)
      expect(loop.length).toBe(AMBIENCE_LOOP_SECONDS[kind] * SR)
      expect(measurePeak(loop)).toBeCloseTo(1, 5)
      // Wrapping round is no bigger a step than any other pair of neighbours.
      let biggestStep = 0
      for (let i = 1; i < loop.length; i += 1) biggestStep = Math.max(biggestStep, Math.abs(loop[i]! - loop[i - 1]!))
      expect(Math.abs(loop[0]! - loop[loop.length - 1]!), kind).toBeLessThanOrEqual(biggestStep * 1.5)
    }
    // The fridge is mains hum: most of it sits on 60 Hz and its harmonics.
    const hum = renderAmbienceLoop('fridge_hum', SR)
    expect(energyAt(hum, 60) + energyAt(hum, 120)).toBeGreaterThan(energyAt(hum, 90) * 50)
  })

  it('generates a short, decaying, unit-energy room impulse with two different channels', () => {
    const [left, right] = renderRoomImpulse(SR)
    expect(left.length).toBeLessThan(SR * 0.6)
    for (const channel of [left, right]) {
      let energy = 0
      for (let i = 0; i < channel.length; i += 1) energy += channel[i]! * channel[i]!
      expect(energy).toBeCloseTo(1, 4)
      expect(rms(channel, 0.3, 0.4)).toBeLessThan(rms(channel, 0.02, 0.08) * 0.1)
    }
    expect(Array.from(left.subarray(1000, 1010))).not.toEqual(Array.from(right.subarray(1000, 1010)))
  })
})

describe('table sound space and mixing rules', () => {
  it('pans by where the seat is and thins out with distance', () => {
    const spot = { pan: 0, gain: 1, wet: 0 }
    const right = { ...getTableSoundSpatial(3.3, -0.8, spot) }
    const left = { ...getTableSoundSpatial(-3.3, -0.8, spot) }
    const near = { ...getTableSoundSpatial(0, 2.6, spot) }
    const far = { ...getTableSoundSpatial(0, -2.5, spot) }
    expect(right.pan).toBeGreaterThan(0.3)
    expect(left.pan).toBeCloseTo(-right.pan, 6)
    expect(near.pan).toBeCloseTo(0, 6)
    expect(far.gain).toBeLessThan(near.gain)
    expect(far.wet).toBeGreaterThan(near.wet)
    expect(far.gain).toBeGreaterThan(0.4)
    const extreme = getTableSoundSpatial(40, 0, spot)
    expect(extreme.pan).toBeLessThanOrEqual(PAN_WIDTH)
    expect(extreme.wet).toBeLessThanOrEqual(0.32)
    expect(getTableSoundSpatial(3.3, -0.8, spot, 0.5).pan).toBeCloseTo(right.pan * 0.5, 6)
  })

  it('seats players clockwise from the listener, left first', () => {
    const players = [
      { id: 'hero', seatIndex: 2 },
      { id: 'next', seatIndex: 3 },
      { id: 'across', seatIndex: 6 },
      { id: 'previous', seatIndex: 1 },
    ] as never
    expect(getRelativeSoundSeat({ players }, 'hero', 'hero')).toBe(0)
    expect(getRelativeSoundSeat({ players }, 'next', 'hero')).toBe(1)
    expect(getRelativeSoundSeat({ players }, 'across', 'hero')).toBe(4)
    expect(getRelativeSoundSeat({ players }, 'previous', 'hero')).toBe(7)
    // A spectator (no seat of their own) hears the table from seat 0's side.
    expect(getRelativeSoundSeat({ players }, 'across', 'rail')).toBe(6)
    expect(getRelativeSoundSeat(undefined, 'across', 'hero')).toBe(0)
    expect(getSeatSoundPosition(1)[0]).toBeLessThan(0)
    expect(getSeatSoundPosition(7)[0]).toBeGreaterThan(0)
    expect(getSeatSoundPosition(4)[1]).toBeLessThan(getSeatSoundPosition(0)[1])
  })

  it('gives every game cue a sound on the flat table', () => {
    const cues: PokerSoundCueKind[] = [
      'hand_start', 'board_flop', 'board_turn', 'board_river', 'fold', 'check', 'call', 'bet', 'raise', 'all_in',
      'your_turn', 'fold_win', 'showdown_card', 'showdown_winner', 'pot_payout', 'card_peek', 'card_settle', 'timer_warning',
    ]
    for (const cue of cues) {
      const requests = planCueSounds(cue, 2, -1, false)
      expect(requests.length, cue).toBeGreaterThan(0)
      for (const request of requests) {
        expect(TABLE_SOUND_KINDS, cue).toContain(request.kind)
        expect(request.delay, cue).toBeGreaterThanOrEqual(0)
      }
    }
    expect(planCueSounds('raise', 2, -1, false)[0]).toMatchObject({ kind: 'chips_bet', x: 2, z: -1 })
    expect(planCueSounds('all_in', 2, -1, false)[0]).toMatchObject({ kind: 'chips_shove', intensity: 1 })
    expect(planCueSounds('board_flop', 0, 0, false).map(request => request.kind)).toEqual(['card_board', 'card_board', 'card_board'])
  })

  it('never doubles the chips and cards the 3D room plays itself, and keeps the signals', () => {
    for (const cue of ['hand_start', 'board_flop', 'board_turn', 'board_river', 'fold', 'check', 'call', 'bet', 'raise', 'all_in', 'pot_payout'] as const) {
      expect(isRoomVoicedCue(cue)).toBe(true)
      expect(planCueSounds(cue, 0, 0, true), cue).toEqual([])
    }
    expect(planCueSounds('your_turn', 0, 0, true).map(request => request.kind)).toEqual(['ui_your_turn'])
    expect(planCueSounds('timer_warning', 0, 0, true).map(request => request.kind)).toEqual(['ui_timer_warning'])
    expect(planCueSounds('showdown_winner', 0, 0, true).map(request => request.kind)).toEqual(['ui_win_big'])
    expect(planCueSounds('fold_win', 0, 0, true).map(request => request.kind)).toEqual(['ui_win_small'])
    expect(planCueSounds('fold_win', 0, 0, false).map(request => request.kind)).toEqual(['chips_payout', 'ui_win_small'])
    expect(planCueSounds('card_peek', 0, 0, true).map(request => request.kind)).toEqual(['card_peek'])
  })

  it('caps voices: detail gives way first, signals always get through, and equals replace the oldest', () => {
    const room = Array.from({ length: MAX_TABLE_VOICES - 1 }, () => 1)
    expect(admitTableVoice(room, 0)).toBe(-1)
    const fullOfChips = Array.from({ length: MAX_TABLE_VOICES }, () => 1)
    expect(admitTableVoice(fullOfChips, 0)).toBe(-2)
    expect(admitTableVoice(fullOfChips, 1)).toBe(0)
    expect(admitTableVoice(fullOfChips, 2)).toBe(0)
    const mixed = [2, 1, 0, 1, 0, ...Array.from({ length: MAX_TABLE_VOICES - 5 }, () => 1)]
    expect(admitTableVoice(mixed, 1)).toBe(2)
    expect(admitTableVoice(Array.from({ length: MAX_TABLE_VOICES }, () => 2), 1)).toBe(-2)
    expect(getTableSoundPriority('ui_your_turn')).toBe(2)
    expect(getTableSoundPriority('chips_sweep')).toBe(1)
    expect(getTableSoundPriority('card_deal')).toBe(1)
    expect(getTableSoundPriority('chair_creak')).toBe(0)
  })

  it('shuffles once a hand ends, leans in on big bets, and cycles the fridge slowly', () => {
    expect(isHandJustOver({ phase: 'in_hand', roomCode: 'A' }, { phase: 'between_hands', roomCode: 'A' })).toBe(true)
    expect(isHandJustOver({ phase: 'in_hand', roomCode: 'A' }, { phase: 'in_hand', roomCode: 'A' })).toBe(false)
    expect(isHandJustOver({ phase: 'in_hand', roomCode: 'A' }, { phase: 'between_hands', roomCode: 'B' })).toBe(false)
    expect(isHandJustOver(undefined, { phase: 'between_hands', roomCode: 'A' })).toBe(false)
    expect(planBetBodySound('chips_shove', 1, 0.1)).toBe('chair_creak')
    expect(planBetBodySound('chips_splash', 0.6, 0.1)).toBe('cloth_rustle')
    expect(planBetBodySound('chips_splash', 0.2, 0.1)).toBeNull()
    expect(planBetBodySound('chips_sweep', 1, 0.1)).toBeNull()
    for (const roll of [0, 0.5, 1, 7]) {
      expect(getFridgePhaseSeconds(true, roll)).toBeGreaterThanOrEqual(30)
      expect(getFridgePhaseSeconds(false, roll)).toBeLessThanOrEqual(100)
    }
    expect(getAmbienceMode(true, 'basement')).toBe('basement')
    expect(getAmbienceMode(true, 'rooftop')).toBe('room')
    expect(getAmbienceMode(false, 'basement')).toBe('room')
  })

  it('soft-clips the bus under full scale without touching normal levels', () => {
    const curve = createSoftClipCurve(1025)
    const at = (x: number) => curve[Math.round(((x + 1) / 2) * 1024)]!
    expect(at(0)).toBeCloseTo(0, 6)
    expect(at(0.5)).toBeCloseTo(0.5, 3)
    expect(at(-0.5)).toBeCloseTo(-0.5, 3)
    expect(at(SOFT_CLIP_KNEE - 0.01)).toBeCloseTo(SOFT_CLIP_KNEE - 0.01, 2)
    expect(at(1)).toBeCloseTo(SOFT_CLIP_CEILING, 6)
    expect(at(-1)).toBeCloseTo(-SOFT_CLIP_CEILING, 6)
    for (let i = 1; i < curve.length; i += 1) expect(curve[i]!).toBeGreaterThanOrEqual(curve[i - 1]!)
  })
})

describe('table sound bus', () => {
  it('delivers emits to subscribers and stops after unsubscribing', () => {
    const heard: unknown[][] = []
    const stop = subscribeTableSound((...args) => { heard.push(args) })
    emitTableSound('chips_splash', 0.25, 1.5, -2, 8, 0.6, 0.7)
    expect(heard).toEqual([['chips_splash', 0.25, 1.5, -2, 8, 0.6, 0.7]])
    stop()
    emitTableSound('chip_single')
    expect(heard).toHaveLength(1)
  })

  it('tracks whether a 3D room is voicing the table', () => {
    expect(isTableSoundRoomActive()).toBe(false)
    expect(getTableSoundRoomTheme()).toBe('')
    const release = claimTableSoundRoom('basement')
    expect(isTableSoundRoomActive()).toBe(true)
    expect(getTableSoundRoomTheme()).toBe('basement')
    // A scene rebuild claims again before the old scene lets go.
    const releaseRebuilt = claimTableSoundRoom('basement')
    release()
    release()
    expect(isTableSoundRoomActive()).toBe(true)
    releaseRebuilt()
    expect(isTableSoundRoomActive()).toBe(false)
  })

  it('sounds a body only on the frame its posture or idle changes', () => {
    const heard: string[] = []
    subscribeTableSound(kind => { heard.push(kind) })
    let clock = 0
    const frame = (posture: number, idleAt: number, idleKind: number, audible = true, player = 'p1') => {
      clock += 10_000
      noteSeatBody(player, posture, idleAt, idleKind, 3, -2, audible, clock)
    }
    frame(0, Number.NEGATIVE_INFINITY, 0)
    for (let i = 0; i < 100; i += 1) frame(0, Number.NEGATIVE_INFINITY, 0)
    expect(heard).toEqual([])
    frame(0.75, Number.NEGATIVE_INFINITY, 0)
    expect(heard).toEqual(['cloth_rustle'])
    frame(0.75, Number.NEGATIVE_INFINITY, 0)
    expect(0.75 - -0.9).toBeGreaterThanOrEqual(BODY_CREAK_POSTURE_DELTA)
    frame(-0.9, Number.NEGATIVE_INFINITY, 0)
    expect(heard).toEqual(['cloth_rustle', 'chair_creak'])
    // Sitting back up makes no sound.
    frame(0, Number.NEGATIVE_INFINITY, 0)
    expect(heard).toHaveLength(2)
    frame(0, 12, 4)
    expect(heard.slice(2)).toEqual(['chip_riffle', 'chip_riffle'])
    for (let i = 0; i < 50; i += 1) frame(0, 12, 4)
    frame(0, Number.NEGATIVE_INFINITY, 4)
    expect(heard).toHaveLength(4)
    // The local player's own (hidden) body is tracked but silent.
    frame(0, 30, 0, false)
    expect(heard).toHaveLength(4)
    // A whole table fidgeting at once is one sound, not seven.
    for (const player of ['a', 'b', 'c', 'd']) noteSeatBody(player, 0, Number.NEGATIVE_INFINITY, 0, 1, 1, true, clock + 20_000)
    for (const player of ['a', 'b', 'c', 'd']) noteSeatBody(player, 0.75, 50, 4, 1, 1, true, clock + 20_001)
    expect(heard.slice(4)).toEqual(['cloth_rustle', 'chip_riffle', 'chip_riffle'])
  })
})

describe('table sound timing mirrors the renderer', () => {
  it('uses the same motion constants as the 3D room', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { BOARD_DEAL_SECONDS } = await import('@/components/three/cardMeshes')
    const deal = await import('@/components/three/dealerDeal')
    const { CHIP_SETTLE_SECONDS } = await import('@/components/three/tableWagerLayout')
    const synth = await import('@/lib/audio/tableSoundSynth')
    expect(synth.SOUND_CHIP_SETTLE_SECONDS).toBe(CHIP_SETTLE_SECONDS)
    expect(synth.SOUND_DEAL_TOUCHDOWN).toBe(deal.DEAL_TOUCHDOWN)
    expect(synth.SOUND_BOARD_SLIDE_END).toBe(deal.BOARD_TURN_SLIDE_END)
    expect(synth.SOUND_BOARD_FLIP_END).toBe(deal.BOARD_TURN_FLIP_END)
    // The board card's default length is the renderer's BOARD_DEAL_SECONDS.
    expect(renderTableSound('card_board', SR, 1).length).toBe(Math.ceil((BOARD_DEAL_SECONDS + 0.14) * SR))

    const room = readFileSync(join(process.cwd(), 'components', 'three', 'DesktopPokerRoom3D.tsx'), 'utf8')
    expect(room).toContain(`const WAGER_TOSS_FLIGHT_SECONDS = ${SOUND_TOSS_FLIGHT_SECONDS}`)
    expect(room).toContain(`const WAGER_TOSS_STAGGER_SECONDS = ${synth.SOUND_TOSS_STAGGER_SECONDS}`)
    expect(room).toContain(`const WAGER_SLUMP_AT = ${SOUND_SLUMP_AT}`)
    const bus = readFileSync(join(process.cwd(), 'lib', 'audio', 'tableSoundBus.ts'), 'utf8')
    expect(bus).toContain(`const FOLD_RELEASE_SECONDS = ${deal.FOLD_RELEASE_AT} * 0.98`)
    expect(bus).toContain(`const FOLD_SLIDE_SECONDS = (${deal.FOLD_STOP_AT} - ${deal.FOLD_RELEASE_AT}) * 0.98`)
  })

  it('has the room report each motion it starts, and nothing else touches Web Audio there', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const room = readFileSync(join(process.cwd(), 'components', 'three', 'DesktopPokerRoom3D.tsx'), 'utf8')
    for (const hook of ['emitWagerSound(', 'emitSweepSound(', "emitTableSound('chips_payout'", 'emitHoleDealSound(', "emitTableSound('card_board'", 'emitSeatActionSound(', 'emitDrinkSound(', 'noteSeatBody(', 'claimTableSoundRoom(']) {
      expect(room, hook).toContain(hook)
    }
    expect(room).not.toMatch(/AudioContext/)
  })
})

describe('room sound hooks', () => {
  it('turns a wager into the sound of how it went in', () => {
    const heard: unknown[][] = []
    subscribeTableSound((...args) => { heard.push(args) })
    emitWagerSound('flick', 0.25, 1, -1, 6, 0.5, 0.74, false, false)
    emitWagerSound('slide', 0.05, 1, -1, 3, 0, 0.72, false, false)
    emitWagerSound('shove', 0.25, 1, -1, 28, 0.9, 0.57, true, false)
    emitWagerSound('shove', 0.25, 1, -1, 28, 0.9, 0.57, true, true)
    expect(heard.map(args => [args[0], args[1], args[5]])).toEqual([
      ['chips_splash', 0.25, 0.5],
      ['chips_shove', 0.05, 0],
      ['chips_shove', 0.25, 1],
      ['chips_bet', 0, 0.9],
    ])
  })

  it('gathers every bet swept in the same instant into one rattle', async () => {
    const heard: unknown[][] = []
    subscribeTableSound((...args) => { heard.push(args) })
    emitSweepSound(-2, 0, 5, 0.55)
    emitSweepSound(2, 0, 7, 0.55)
    emitSweepSound(0, -3, 4, 0.55)
    expect(heard).toEqual([])
    await Promise.resolve()
    expect(heard).toEqual([['chips_sweep', 0, 0, -1, 16, 0, 0.55]])
    emitSweepSound(1, 1, 2, 0.55)
    await Promise.resolve()
    expect(heard[1]).toEqual(['chips_sweep', 0, 1, 1, 2, 0, 0.55])
  })

  it('voices folds, checks, deals and drinks, and is silent with nobody listening', () => {
    emitSeatActionSound('fold', 4, -2, false)
    const heard: unknown[][] = []
    subscribeTableSound((...args) => { heard.push(args) })
    emitSeatActionSound('fold', 4, -2, false)
    emitSeatActionSound('check', 4, -2, true)
    emitSeatActionSound('check', 4, -2, false)
    emitSeatActionSound('raise', 4, -2, false)
    emitHoleDealSound(0.5, 1.7, 4, -2, 0.5)
    emitDrinkSound('water', 4, -2)
    emitDrinkSound('beer', 4, -2)
    expect(heard.map(args => args[0])).toEqual([
      'card_fold', 'check_tap', 'check_tap', 'card_deal', 'card_deal',
      'glass_lift', 'ice_clink', 'glass_set', 'glass_lift', 'glass_set',
    ])
    expect(heard[1]![4]).toBe(2)
    expect(heard[2]![4]).toBe(1)
    expect(heard[3]![1]).toBe(0.5)
    expect(heard[4]![1]).toBe(1.7)
    expect(rms(renderTableSound('check_tap', SR, 1, { chips: 1, seconds: 0.28 }), 0.25, 0.35)).toBeLessThan(
      rms(renderTableSound('check_tap', SR, 1, { chips: 2, seconds: 0.28 }), 0.25, 0.35) * 0.2
    )
  })
})
