/**
 * The decisions behind the table's sound, kept pure so they can be tested
 * without an AudioContext: where a sound sits in the stereo field, which
 * sounds a game cue turns into, how many voices may play at once, and how the
 * fridge compressor cycles.
 */
import type { PokerSoundCueKind } from '@/lib/poker/soundscape'
import type { TableState } from '@/lib/poker/types'
import type { TableSoundKind } from './tableSoundSynth'

export interface TableSoundRequest {
  kind: TableSoundKind
  /** Seconds from now. */
  delay: number
  x: number
  z: number
  chips?: number
  intensity?: number
  seconds?: number
}

// ---------------------------------------------------------------------------
// Space. Positions are in the 3D room's world space: x to the local player's
// right, z toward them; the table is centred near the origin and the player
// (and the camera, cameraFraming.ts) sits at about z = 6.
// ---------------------------------------------------------------------------

export const LISTENER_X = 0
export const LISTENER_Z = 6.05
/** Sounds this far left or right of the listener are panned fully (before PAN_WIDTH). */
export const PAN_FULL_AT = 5.2
/** How far the pan may go: never hard left or right, the room is small. */
export const PAN_WIDTH = 0.85
/** Level lost per metre beyond DISTANCE_NEAR. */
export const DISTANCE_ROLLOFF = 0.085
export const DISTANCE_NEAR = 1.5
/** Reverb send: a floor, plus more room the further away the sound is. */
export const REVERB_SEND_NEAR = 0.1
export const REVERB_SEND_PER_METRE = 0.022
export const REVERB_SEND_MAX = 0.32

/** Where the local player's own sounds (their cards, UI cues) sit: dead centre, close. */
export const HERO_SOUND_X = 0
export const HERO_SOUND_Z = 4.4
/** The middle of the felt (deck, board, shuffle). */
export const TABLE_CENTRE_X = 0
export const TABLE_CENTRE_Z = 0.2

export interface TableSoundSpatial {
  /** -1 (left) .. 1 (right). */
  pan: number
  /** Distance attenuation, 0..1. */
  gain: number
  /** Reverb send, 0..1. */
  wet: number
}

/** Writes pan, level and reverb send for a sound at (x, z) into `out` (no allocation). */
export function getTableSoundSpatial(x: number, z: number, out: TableSoundSpatial, width = 1): TableSoundSpatial {
  const dx = x - LISTENER_X
  const dz = z - LISTENER_Z
  const distance = Math.hypot(dx, dz)
  out.pan = clamp(dx / PAN_FULL_AT, -1, 1) * PAN_WIDTH * width
  out.gain = 1 / (1 + DISTANCE_ROLLOFF * Math.max(0, distance - DISTANCE_NEAR))
  out.wet = clamp(REVERB_SEND_NEAR + REVERB_SEND_PER_METRE * distance, REVERB_SEND_NEAR, REVERB_SEND_MAX)
  return out
}

/**
 * Betting spots by seat relative to the local player (0 = you, then clockwise:
 * 1 is to your left, 7 to your right), on the same horseshoe as the 3D table
 * (tableWagerLayout.ts TABLE_SEAT_POSITIONS, pulled in toward the betting line).
 * Used when the flat 2D table plays a sound: it has no world positions.
 */
const SEAT_SOUND_POSITIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 2.6],
  [-3.3, -0.8],
  [-2.6, -1.7],
  [-1.4, -2.3],
  [0, -2.5],
  [1.4, -2.3],
  [2.6, -1.7],
  [3.3, -0.8],
]

/** Stereo width of the flat table: phones and small speakers get a gentler spread. */
export const FLAT_TABLE_PAN_WIDTH = 0.6

/** The seat (0..7, relative to the local player) a player's sounds come from. Spectators hear from seat 0's side. */
export function getRelativeSoundSeat(state: Pick<TableState, 'players'> | undefined, playerId: string | undefined, yourId: string): number {
  if (!state || !playerId) return 0
  const player = state.players.find(candidate => candidate.id === playerId)
  if (!player) return 0
  const hero = state.players.find(candidate => candidate.id === yourId)
  const heroSeat = hero?.seatIndex ?? 0
  return (((player.seatIndex - heroSeat) % 8) + 8) % 8
}

export function getSeatSoundPosition(relativeSeat: number): readonly [number, number] {
  return SEAT_SOUND_POSITIONS[((Math.round(relativeSeat) % 8) + 8) % 8]!
}

// ---------------------------------------------------------------------------
// Game cue -> sounds.
// ---------------------------------------------------------------------------

/** Cues the 3D room voices itself, at the moment its own chips and cards move. */
const ROOM_VOICED_CUES: ReadonlySet<PokerSoundCueKind> = new Set<PokerSoundCueKind>([
  'hand_start', 'board_flop', 'board_turn', 'board_river', 'fold', 'check', 'call', 'bet', 'raise', 'all_in', 'pot_payout', 'showdown_card',
])

export function isRoomVoicedCue(kind: PokerSoundCueKind): boolean {
  return ROOM_VOICED_CUES.has(kind)
}

/**
 * The sounds a game cue plays. (x, z) is where the acting player sits (ignored
 * for cues that belong to the table or to you). With `roomVoiced` the 3D room
 * is mounted and plays chips and cards in time with its own motion, so only
 * the cue's signal (turn chime, win notes) is left here.
 */
export function planCueSounds(kind: PokerSoundCueKind, x: number, z: number, roomVoiced: boolean): TableSoundRequest[] {
  if (roomVoiced && ROOM_VOICED_CUES.has(kind)) return []
  const centre = { x: TABLE_CENTRE_X, z: TABLE_CENTRE_Z }
  const hero = { x: HERO_SOUND_X, z: HERO_SOUND_Z }
  switch (kind) {
    case 'hand_start':
      // A quick deal round the table: six pitched cards, the last two to you.
      return [0, 1, 2, 3, 4, 5].map(index => {
        const [seatX, seatZ] = index >= 4 ? [HERO_SOUND_X, 2.8] : getSeatSoundPosition(1 + index * 2)
        return { kind: 'card_deal' as const, delay: index * 0.085, x: seatX, z: seatZ, seconds: 0.26 }
      })
    case 'board_flop':
      return [0, 1, 2].map(index => ({ kind: 'card_board' as const, delay: index * 0.15, x: (index - 1) * 0.5, z: centre.z, seconds: 0.36 }))
    case 'board_turn':
      return [{ kind: 'card_board', delay: 0, x: 0.8, z: centre.z, seconds: 0.4 }]
    case 'board_river':
      return [{ kind: 'card_board', delay: 0, x: 1.3, z: centre.z, seconds: 0.4 }]
    case 'fold':
      return [{ kind: 'card_fold', delay: 0, x, z, seconds: 0.4 }]
    case 'check':
      return [{ kind: 'check_tap', delay: 0, x, z }]
    case 'call':
      return [{ kind: 'chips_bet', delay: 0, x, z, chips: 4, intensity: 0.25 }]
    case 'bet':
      return [{ kind: 'chips_bet', delay: 0, x, z, chips: 7, intensity: 0.45 }]
    case 'raise':
      return [{ kind: 'chips_bet', delay: 0, x, z, chips: 11, intensity: 0.65 }]
    case 'all_in':
      return [{ kind: 'chips_shove', delay: 0, x, z, chips: 22, intensity: 1, seconds: 0.5 }]
    case 'your_turn':
      return [{ kind: 'ui_your_turn', delay: 0, ...hero }]
    case 'timer_warning':
      return [{ kind: 'ui_timer_warning', delay: 0, ...hero }]
    case 'fold_win':
      return roomVoiced
        ? [{ kind: 'ui_win_small', delay: 0.12, ...hero }]
        : [
            { kind: 'chips_payout', delay: 0, ...centre, chips: 10, seconds: 0.5 },
            { kind: 'ui_win_small', delay: 0.12, ...hero },
          ]
    case 'showdown_card':
      return [{ kind: 'card_flip', delay: 0, ...centre }]
    case 'showdown_winner':
      return [{ kind: 'ui_win_big', delay: 0, ...hero }]
    case 'pot_payout':
      return [{ kind: 'chips_payout', delay: 0, ...centre, chips: 16, seconds: 0.7 }]
    case 'card_peek':
      return [{ kind: 'card_peek', delay: 0, ...hero }]
    case 'card_settle':
      return [{ kind: 'card_settle', delay: 0, ...hero }]
    default:
      return []
  }
}

/**
 * What else is heard when the 3D room reports a bet going in: the player
 * leaning in over the table. `roll` is any 0..1 random value.
 */
export function planBetBodySound(kind: TableSoundKind, intensity: number, roll: number): TableSoundKind | null {
  if (kind === 'chips_shove' && intensity >= 0.8) return roll < 0.6 ? 'chair_creak' : 'cloth_rustle'
  if ((kind === 'chips_shove' || kind === 'chips_splash') && intensity >= 0.45) return roll < 0.7 ? 'cloth_rustle' : null
  return null
}

/** Seconds after a hand ends that the deck is shuffled for the next one (the payout plays first). */
export const SHUFFLE_DELAY_SECONDS = 1.5

/** True on the snapshot where a hand has just ended: the deck gets shuffled. */
export function isHandJustOver(previous: Pick<TableState, 'phase' | 'roomCode'> | undefined, next: Pick<TableState, 'phase' | 'roomCode'> | undefined): boolean {
  return Boolean(previous && next && previous.roomCode === next.roomCode && previous.phase === 'in_hand' && next.phase === 'between_hands')
}

// ---------------------------------------------------------------------------
// Voices.
// ---------------------------------------------------------------------------

/** Most one-shot sounds playing or booked at once (each is one buffer source): a full table's deal alone books 16. */
export const MAX_TABLE_VOICES = 28

/** 2 = signals to the player, 1 = chips and cards, 0 = room and body detail. */
export function getTableSoundPriority(kind: TableSoundKind): 0 | 1 | 2 {
  if (kind.startsWith('ui_')) return 2
  if (kind.startsWith('chip') || kind.startsWith('card') || kind === 'check_tap') return 1
  return 0
}

/**
 * Whether a new voice may start when `activePriorities` are already playing
 * (oldest first). Returns -1 to start it with room to spare, the index of the
 * voice to cut off for it, or -2 to drop the new sound: the oldest voice of
 * the lowest priority goes, and never one more important than the newcomer.
 */
export function admitTableVoice(activePriorities: readonly number[], incoming: number, max = MAX_TABLE_VOICES): number {
  if (activePriorities.length < max) return -1
  let victim = -2
  let lowest = incoming + 1
  for (let index = 0; index < activePriorities.length; index += 1) {
    const priority = activePriorities[index]!
    if (priority < lowest) {
      victim = index
      lowest = priority
    }
  }
  return victim
}

// ---------------------------------------------------------------------------
// Room tone.
// ---------------------------------------------------------------------------

export type TableAmbienceMode = 'off' | 'room' | 'basement'

/**
 * Ambience gains (the loops are peak-normalised to 1). Deliberately very low:
 * the room should be felt more than heard.
 */
export const AMBIENCE_LEVELS = {
  room_tone: 0.012,
  fridge_hum: 0.014,
  electric_buzz: 0.003,
} as const

/** The basement fridge stands in the far left corner (themeProps.ts buildBasement). */
export const FRIDGE_X = -9.3
export const FRIDGE_Z = -8.35

/** Seconds the fridge compressor runs (`running`) or rests before it changes over. `roll` is 0..1. */
export function getFridgePhaseSeconds(running: boolean, roll: number): number {
  const unit = clamp(roll, 0, 1)
  return running ? 38 + unit * 32 : 45 + unit * 55
}

/** Table themes whose room has the fridge and the buzzing sign. */
export function getAmbienceMode(roomActive: boolean, theme: string): TableAmbienceMode {
  return roomActive && theme === 'basement' ? 'basement' : 'room'
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
