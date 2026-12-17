import type { Vec3 } from './pokerActionPose'
import { AVATAR_MODEL_KEYS, type PlayerAvatarModelKey, type PlayerAvatarPerson } from '@/lib/profile'

export const REALISTIC_AVATAR_MODEL_KEYS = AVATAR_MODEL_KEYS

export type RealisticAvatarModelKey = PlayerAvatarModelKey

export interface RealisticAvatarModelConfig {
  label: string
  path: string
  scale: Vec3
  position: Vec3
  rotation: Vec3
}

export const REALISTIC_AVATAR_MODELS: Record<RealisticAvatarModelKey, RealisticAvatarModelConfig> = {
  business_man: {
    label: 'Business Man',
    path: '/models/avatars/business-man.glb',
    scale: [2.34, 2.34, 2.34],
    position: [0, -2.42, 0.28],
    rotation: [0, Math.PI, 0],
  },
  casual: {
    label: 'Casual Character',
    path: '/models/avatars/casual-character.glb',
    scale: [2.34, 2.34, 2.34],
    position: [0, -2.42, 0.28],
    rotation: [0, Math.PI, 0],
  },
  hoodie: {
    label: 'Hoodie Character',
    path: '/models/avatars/hoodie-character.glb',
    scale: [2.34, 2.34, 2.34],
    position: [0, -2.42, 0.28],
    rotation: [0, Math.PI, 0],
  },
  worker: {
    label: 'Worker',
    path: '/models/avatars/worker.glb',
    scale: [2.34, 2.34, 2.34],
    position: [0, -2.42, 0.28],
    rotation: [0, Math.PI, 0],
  },
  punk: {
    label: 'Punk',
    path: '/models/avatars/punk.glb',
    scale: [2.3, 2.3, 2.3],
    position: [0, -2.5, 0.28],
    rotation: [0, Math.PI, 0],
  },
  adventurer: {
    label: 'Adventurer',
    path: '/models/avatars/adventurer.glb',
    scale: [2.26, 2.26, 2.26],
    position: [0, -2.36, 0.28],
    rotation: [0, Math.PI, 0],
  },
}

export function getAvatarModelConfig(key: RealisticAvatarModelKey) {
  return REALISTIC_AVATAR_MODELS[key]
}

/**
 * Realistic people (Microsoft Rocketbox, MIT) shown for the saved model keys.
 * Each key maps to one or two people, picked per player so a full table shows
 * all of them; the Quaternius GLB of the same key stays the fallback. The
 * female-party models are reserved for the win-streak companion.
 */
export interface RocketboxAvatarModel {
  label: string
  path: string
  gender: 'male' | 'female'
}

export const ROCKETBOX_AVATAR_MODELS = {
  'male-adult-04': { label: 'Platinum Drip', path: '/models/avatars/rocketbox/male-adult-04.glb', gender: 'male' },
  'male-adult-12': { label: 'Gold Drip', path: '/models/avatars/rocketbox/male-adult-12.glb', gender: 'male' },
  'male-adult-18': { label: 'Diamond Drip', path: '/models/avatars/rocketbox/male-adult-18.glb', gender: 'male' },
  'business-male-05': { label: 'Rose Gold Drip', path: '/models/avatars/rocketbox/business-male-05.glb', gender: 'male' },
} as const satisfies Record<PlayerAvatarPerson, RocketboxAvatarModel>

export type RocketboxAvatarModelId = keyof typeof ROCKETBOX_AVATAR_MODELS

export const ROCKETBOX_MODELS_BY_KEY: Record<RealisticAvatarModelKey, readonly RocketboxAvatarModelId[]> = {
  business_man: ['business-male-05', 'male-adult-12', 'male-adult-04', 'male-adult-18'],
  casual: ['male-adult-12', 'male-adult-04', 'business-male-05', 'male-adult-18'],
  hoodie: ['male-adult-18', 'male-adult-04', 'male-adult-12', 'business-male-05'],
  worker: ['male-adult-12', 'male-adult-18', 'male-adult-04', 'business-male-05'],
  punk: ['male-adult-04', 'male-adult-18', 'business-male-05', 'male-adult-12'],
  adventurer: ['business-male-05', 'male-adult-04', 'male-adult-18', 'male-adult-12'],
}

/** The Quaternius rig the Rocketbox bodies are fitted to (bones, bind rotations, idle clip, seat calibration). */
export const ROCKETBOX_TEMPLATE_KEY: RealisticAvatarModelKey = 'business_man'

/** Which realistic person a player with this model key sits as (stable per player seed). */
export function pickRocketboxModel(key: RealisticAvatarModelKey, seed: string): RocketboxAvatarModelId {
  const options = ROCKETBOX_MODELS_BY_KEY[key] ?? ROCKETBOX_MODELS_BY_KEY[ROCKETBOX_TEMPLATE_KEY]
  let hash = 2166136261
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return options[(hash >>> 0) % options.length]!
}

/**
 * One realistic person per table seat (0-7), the four men in turn round the
 * table. The absolute seat index is the same on every client and stays fixed while
 * a player sits, so each person is unique at the table and stable for the session.
 */
export const ROCKETBOX_PERSON_BY_SEAT: readonly RocketboxAvatarModelId[] = [
  'male-adult-04',
  'male-adult-12',
  'male-adult-18',
  'business-male-05',
]

export function rocketboxPersonForSeat(seatIndex: number): RocketboxAvatarModelId {
  const count = ROCKETBOX_PERSON_BY_SEAT.length
  const index = Number.isFinite(seatIndex) ? ((Math.floor(seatIndex) % count) + count) % count : 0
  return ROCKETBOX_PERSON_BY_SEAT[index]!
}

/** Portrait thumbnail (head and shoulders, seated in the basement light) for the person picker. */
export function rocketboxPortraitPath(id: RocketboxAvatarModelId) {
  return `/models/avatars/rocketbox/portraits/${id}.webp`
}

export interface RealisticSeatClaim {
  id: string
  seatIndex: number
  /** Server time the player sat down (absent on older servers: seat order decides). */
  seatedAt?: number
  /** Their pick, if any. */
  person?: RocketboxAvatarModelId
}

/**
 * Who sits as whom, the same on every client (pure function of the seated players):
 *  - players who picked a person get them, the earliest seated first; a later player who
 *    picked someone already taken gets the closest free alternative (same gender first);
 *  - everyone else (no pick, bots) gets the remaining people by seat index, each starting
 *    from their seat's own person (ROCKETBOX_PERSON_BY_SEAT) and moving round the list.
 * Earlier pickers are never moved by later arrivals; a player without a pick can be moved
 * when someone picks their person.
 */
export function assignRealisticPeople(players: readonly RealisticSeatClaim[]): Map<string, RocketboxAvatarModelId> {
  const result = new Map<string, RocketboxAvatarModelId>()
  const taken = new Set<RocketboxAvatarModelId>()
  const all = ROCKETBOX_PERSON_BY_SEAT
  const byArrival = (a: RealisticSeatClaim, b: RealisticSeatClaim) =>
    (a.seatedAt ?? Number.POSITIVE_INFINITY) - (b.seatedAt ?? Number.POSITIVE_INFINITY) || a.seatIndex - b.seatIndex || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const free = (start: number, gender?: 'male' | 'female') => {
    for (let step = 0; step < all.length; step += 1) {
      const candidate = all[(start + step) % all.length]!
      if (taken.has(candidate)) continue
      if (gender && ROCKETBOX_AVATAR_MODELS[candidate].gender !== gender) continue
      return candidate
    }
    return null
  }
  const seatStart = (seatIndex: number) => all.indexOf(rocketboxPersonForSeat(seatIndex))
  const pickers = players.filter(player => player.person && player.person in ROCKETBOX_AVATAR_MODELS).sort(byArrival)
  for (const player of pickers) {
    const pick = player.person!
    const person = !taken.has(pick)
      ? pick
      : free(all.indexOf(pick), ROCKETBOX_AVATAR_MODELS[pick].gender) ?? free(all.indexOf(pick)) ?? pick
    taken.add(person)
    result.set(player.id, person)
  }
  const rest = players.filter(player => !result.has(player.id)).sort((a, b) => a.seatIndex - b.seatIndex || byArrival(a, b))
  for (const player of rest) {
    // More than eight seated: people repeat (only then).
    const person = free(seatStart(player.seatIndex)) ?? rocketboxPersonForSeat(player.seatIndex)
    taken.add(person)
    result.set(player.id, person)
  }
  return result
}

/**
 * Per person: multiplier for the bare skin of the body texture (hands, arms, neck) so it matches the
 * face. Rocketbox paints the hands about twice as light as the cheeks; measured from the textures
 * (hand vs cheek/nose texels, linear) and applied at 60% (ratio^0.6) since a hand back is a touch
 * lighter than a cheek in life.
 */
export const ROCKETBOX_BODY_SKIN_TONE: Record<RocketboxAvatarModelId, readonly [number, number, number]> = {
  'male-adult-04': [0.608, 0.612, 0.609],
  'male-adult-12': [0.534, 0.516, 0.505],
  'male-adult-18': [0.46, 0.45, 0.445],
  'business-male-05': [0.7, 0.7, 0.7],
}
