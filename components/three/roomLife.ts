import * as THREE from 'three'
import { neonBuzz } from './roomLifeMotion'
import { NEON_LETTER_SLEEVES } from './themeProps'
import { RoomMoments, momentHash, type RoomMomentsInput } from './roomMoments'
import { TABLE_SEAT_POSITIONS } from './tableWagerLayout'
import type { DogRoomInput, RoomDog } from './roomDog'
import type { ThreeTableViewModel } from './tableViewModel'

/**
 * Ambient room life in the basement: the small things that make it feel lived
 * in, and how the room answers the table's big beats (roomMoments.ts).
 *
 * - The dog hears the moments (cues, see roomDog.ts).
 * - The bare bulb's glow (glass, filament, halo; never the key light) shimmers
 *   very slightly, and on a huge pot it lifts a touch, with the haze.
 * - One letter of the HOME GAME neon (themeProps marks it) now and then
 *   flickers; the whole sign only hums (the old whole-sign stutter stays in the
 *   lounge sign).
 * - On an all-in the room hushes: the bulb's spill on the back wall and the
 *   vignette dim the edges a hair, the neon stops its chatter and dims a touch,
 *   the TV glow drops.
 *
 * Uniforms and existing light levels only: no new draws, no new programs, no
 * camera motion, nothing allocated per frame. Tiers 2 and 3 (and reduced
 * motion) keep only the dog's cues: the room itself stays as it is.
 */

/** Neon letter flicker: a cycle of this many seconds may hold one flicker. */
export const NEON_LETTER_CYCLE = 19
/** About this share of cycles has a flicker. */
export const NEON_LETTER_CHANCE = 0.7
/** The flicker never drops the letter below this (it is a tired tube, not a dead one). */
export const NEON_LETTER_FLOOR = 0.12
/** The lamp's lift on a huge pot (share of the bulb's glow) and the all-in hush on the edges. */
export const LAMP_SWELL_GAIN = 0.22
export const WASH_SWELL_GAIN = 0.12
export const WASH_HUSH_DIM = 0.28
export const VIGNETTE_HUSH = 0.1
export const NEON_HUSH_DIM = 0.14
export const TV_HUSH_DIM = 0.35

/**
 * Brightness of the flickering neon letter at `time` (1 = steady). A pure
 * function of the clock: cycle k may hold one short flicker at a seeded moment,
 * in one of three seeded patterns (a stutter, a sag with chatter, a double
 * blink), each well under a second.
 */
export function neonLetterFlicker(time: number): number {
  if (!Number.isFinite(time)) return 1
  const cycle = Math.floor(time / NEON_LETTER_CYCLE)
  if (momentHash(cycle, 71) >= NEON_LETTER_CHANCE) return 1
  const start = 1.5 + momentHash(cycle, 72) * (NEON_LETTER_CYCLE - 4)
  const local = time - cycle * NEON_LETTER_CYCLE - start
  if (local < 0 || local >= 1.1) return 1
  const pattern = Math.floor(momentHash(cycle, 73) * 3)
  const f = NEON_LETTER_FLOOR
  if (pattern === 0) {
    // Stutter: low, on, low, nearly on, half, steady.
    return local < 0.06 ? f : local < 0.13 ? 1 : local < 0.2 ? f + 0.12 : local < 0.27 ? 0.93 : local < 0.38 ? 0.62 : 1
  }
  if (pattern === 1) {
    // Sag: the tube dims over a beat, chattering, and comes back.
    const sag = Math.sin(Math.min(1, local / 0.9) * Math.PI)
    return 1 - sag * (0.62 + 0.18 * Math.sin(local * 63))
  }
  // Double blink.
  return local < 0.05 ? f : local < 0.17 ? 1 : local < 0.24 ? f : 1
}

/** The bare bulb's glow: a very slight, uneven shimmer around 1 (never the light it throws). */
export function bulbShimmer(time: number): number {
  if (!Number.isFinite(time)) return 1
  return 1 + 0.014 * Math.sin(time * 9.1) * Math.sin(time * 2.3 + 1) + 0.008 * Math.sin(time * 31.7 + 0.4)
}

interface BulbLook {
  root: THREE.Object3D
  glass: THREE.MeshStandardMaterial | null
  glassBase: number
  filament: THREE.MeshBasicMaterial | null
  filamentBase: THREE.Color
  halo: THREE.SpriteMaterial | null
  haloBase: THREE.Color
}

export interface RoomLifeHooks {
  dog: RoomDog
  /** Bulb spill on the back wall (theme profile sets its level). */
  wash: THREE.Light
  /** The vignette pass's strength uniform (null without post effects). */
  vignette: { value: number } | null
  /**
   * A tier 2-3 device or the baked room: the room is left exactly as it is
   * (only the dog hears the table), and the neon letter's split is undone so
   * each sign mesh is one draw again.
   */
  simple: boolean
}

export class RoomLife {
  readonly moments = new RoomMoments()
  /** What the dog hears every frame. */
  readonly dogInput: DogRoomInput = { hush: 0, actor: null, actorX: 0, actorZ: 0 }
  /** Haze swell (0..1): a winner, eased (it used to step), or the big-pot swell. */
  airBoost = 0
  /** TV wall glow level (1 = as tuned). */
  tvGlow = 1
  /** Bulb glow gain applied this frame (1 = as tuned). */
  lampGain = 1
  private cueSeen = 0
  private hand: number | undefined = undefined
  private potPeak = 0
  private readonly input: RoomMomentsInput = { time: 0, handNumber: undefined, inHand: false, potBlinds: 0, allInKey: null, winner: false, showdown: false, reducedMotion: false }
  private bulb: BulbLook | null = null
  private washBase: number | null = null
  private washGain = 1
  private vignetteBase: number | null = null
  private neonFlickerOn = false

  constructor(private readonly hooks: RoomLifeHooks) {}

  /**
   * Once per frame, before the dog, the air, the neon and the TV read their levels.
   * `basement`: the basement (not chill) is on; `quality`: render tier (0 = top);
   * `bulbRoot`: the theme build holding the bulb prop.
   */
  update(time: number, delta: number, reducedMotion: boolean, basement: boolean, quality: number, view: ThreeTableViewModel, bulbRoot: THREE.Object3D | null) {
    const full = !this.hooks.simple && basement && quality < 2 && !reducedMotion
    // Table moments: the hand's peak pot, an all-in, a winner, a showdown reveal.
    if (view.handNumber !== this.hand) {
      this.hand = view.handNumber
      this.potPeak = 0
    }
    this.potPeak = Math.max(this.potPeak, Number.isFinite(view.pot) ? view.pot : 0)
    let winner = false
    let showdown = false
    for (let index = 0; index < view.players.length; index += 1) {
      const player = view.players[index]!
      if (player.isWinner) winner = true
      if (!player.isHero && player.visibleCards.length > 0) showdown = true
    }
    const input = this.input
    input.time = time
    input.handNumber = view.handNumber
    input.inHand = view.phase === 'in_hand'
    input.potBlinds = this.potPeak / Math.max(1, view.bigBlind || 1)
    input.allInKey = view.allInAnnouncement?.actionKey ?? null
    input.winner = winner
    input.showdown = view.phase === 'between_hands' && showdown
    input.reducedMotion = reducedMotion
    const moments = this.moments.update(input)
    // The dog hears every cue, even while it is out of sight.
    if (moments.cueSerial !== this.cueSeen) {
      this.cueSeen = moments.cueSerial
      if (moments.cue && !reducedMotion) this.hooks.dog.brain.cue(moments.cue, moments.cueHand, time)
    }
    const hush = full ? moments.hush : 0
    const swell = full ? moments.swell : 0
    this.dogInput.hush = moments.hush
    // Whose turn it is: awake, the dog looks over at them (a little late).
    const acting = view.phase === 'in_hand' ? view.actingVisualSeat ?? null : null
    const seat = acting === null ? undefined : TABLE_SEAT_POSITIONS[acting as keyof typeof TABLE_SEAT_POSITIONS]
    this.dogInput.actor = seat ? acting : null
    if (seat) {
      this.dogInput.actorX = seat[0]
      this.dogInput.actorZ = seat[2]
    }
    // Haze: eased toward the winner swell instead of stepping.
    const boostTarget = Math.max(winner ? 1 : 0, swell)
    this.airBoost += (boostTarget - this.airBoost) * (1 - Math.exp(-Math.max(0, delta) * 2.5))
    this.tvGlow = 1 - TV_HUSH_DIM * hush
    // The bulb's glow: shimmer, and the lift on a huge pot.
    this.lampGain = full ? bulbShimmer(time) * (1 + LAMP_SWELL_GAIN * swell) : 1
    this.applyBulb(bulbRoot, this.lampGain)
    // The edges: the bulb's spill on the back wall, the vignette.
    const wash = this.hooks.wash
    if (this.washBase === null || Math.abs(wash.intensity - this.washBase * this.washGain) > 1e-4) {
      // The theme changed the level since the last frame: that is the new base.
      this.washBase = wash.intensity
    }
    this.washGain = full ? (1 + WASH_SWELL_GAIN * swell) * (1 - WASH_HUSH_DIM * hush) : 1
    wash.intensity = this.washBase * this.washGain
    const vignette = this.hooks.vignette
    if (vignette) {
      this.vignetteBase ??= vignette.value
      vignette.value = this.vignetteBase + VIGNETTE_HUSH * hush
    }
    this.neonFlickerOn = full
  }

  /**
   * The neon: the basement sign hums (no whole-sign stutter), one letter
   * flickers now and then, and the hush quiets it; the lounge sign keeps its
   * old buzz and stutter.
   */
  applyNeon(materials: ReadonlyArray<THREE.MeshStandardMaterial>, time: number, reducedMotion: boolean, basement: boolean) {
    const hush = this.neonFlickerOn ? this.moments.hush : 0
    let level: number
    if (reducedMotion) level = 1
    else if (basement) {
      const hum = 1 + (0.012 * Math.sin(time * 61) + 0.01 * Math.sin(time * 3.1)) * (1 - hush)
      level = hum * (1 - NEON_HUSH_DIM * hush)
    } else level = neonBuzz(time) * (1 + Math.sin(time * 23) * 0.012)
    const letter = this.neonFlickerOn && !reducedMotion ? 1 + (neonLetterFlicker(time) - 1) * (1 - hush) : 1
    for (let index = 0; index < materials.length; index += 1) {
      const material = materials[index]!
      const base = Number(material.userData.baseEmissive ?? 1)
      const own = material.userData.neonLetter ? letter : 1
      material.emissiveIntensity = base * level * own
      // The letter's glass sleeve dims with its core.
      if (material.userData.neonLetter) {
        const sleeve = NEON_LETTER_SLEEVES.get(material)
        if (sleeve) sleeve.material.color.copy(sleeve.base).multiplyScalar((0.15 + 0.85 * own) * (1 - NEON_HUSH_DIM * hush))
      }
    }
  }

  private applyBulb(root: THREE.Object3D | null, gain: number) {
    if (!root) return
    let bulb = this.bulb
    if (!bulb || bulb.root !== root) {
      bulb = this.bulb = findBulbLook(root)
      if (this.hooks.simple) collapseNeonLetter(root)
    }
    if (bulb.glass) bulb.glass.emissiveIntensity = bulb.glassBase * gain
    if (bulb.filament) bulb.filament.color.copy(bulb.filamentBase).multiplyScalar(gain)
    if (bulb.halo) bulb.halo.color.copy(bulb.haloBase).multiplyScalar(gain)
  }

  /** Dev and captures: play a table moment now (window.__roomLife.moment('allin' | 'bigpot' | 'showdown')). */
  force(cue: 'allin' | 'bigpot' | 'showdown', time: number, holdSeconds?: number) {
    this.moments.force(cue, time, undefined, holdSeconds)
  }
}

/** Low tiers: the sign and its glass back to one material (one draw each); the letter's own materials are freed. */
export function collapseNeonLetter(root: THREE.Object3D) {
  root.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || (mesh.name !== 'theme-neon-sign' && mesh.name !== 'theme-neon-glass') || !Array.isArray(mesh.material)) return
    const [keep, ...rest] = mesh.material
    if (!keep) return
    mesh.material = keep
    rest.forEach(material => material.dispose())
  })
}

/** The bulb prop's glowing materials, with their tuned levels. */
function findBulbLook(root: THREE.Object3D): BulbLook {
  const look: BulbLook = { root, glass: null, glassBase: 1, filament: null, filamentBase: new THREE.Color(), halo: null, haloBase: new THREE.Color() }
  root.traverse(object => {
    const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined
    if (!material || Array.isArray(material)) return
    if (object.name === 'theme-bulb' && (material as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
      look.glass = material as THREE.MeshStandardMaterial
      look.glassBase = look.glass.emissiveIntensity
    } else if (object.name === 'theme-bulb-filament' && (material as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
      look.filament = material as THREE.MeshBasicMaterial
      look.filamentBase.copy(look.filament.color)
    } else if (object.name === 'theme-bulb-halo' && (material as THREE.SpriteMaterial).isSpriteMaterial) {
      look.halo = material as THREE.SpriteMaterial
      look.haloBase.copy(look.halo.color)
    }
  })
  return look
}

/** Dev handle: window.__roomLife (moments, force a moment, read the levels). */
export function exposeRoomLifeDev(life: RoomLife, clock: () => number) {
  if (typeof window === 'undefined' || process.env.NODE_ENV === 'production') return
  ;(window as unknown as { __roomLife?: unknown }).__roomLife = {
    life,
    moment: (cue: 'allin' | 'bigpot' | 'showdown', holdSeconds?: number) => {
      life.force(cue, clock(), holdSeconds)
      return life.moments.cueSerial
    },
    release: () => life.moments.release(),
    /** The neon letter's level at a room time (captures look ahead for the next flicker). */
    neon: (time?: number) => neonLetterFlicker(time ?? clock()),
    levels: () => ({ hush: +life.moments.hush.toFixed(3), swell: +life.moments.swell.toFixed(3), lamp: +life.lampGain.toFixed(3), air: +life.airBoost.toFixed(3), tv: +life.tvGlow.toFixed(3) }),
  }
}
