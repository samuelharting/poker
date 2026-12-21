import {
  AVATAR_CELEBRATION_OPTIONS,
  AVATAR_IDLE_TELL_OPTIONS,
  AVATAR_JACKET_COLOR_OPTIONS,
  AVATAR_MODEL_KEYS,
  AVATAR_PERSON_OPTIONS,
  type PlayerAvatarCustomization,
  type PlayerAvatarPerson,
} from './profile'

/** Outfits per person: one per seat, so a full table never has two people dressed the same. */
export const TABLE_OUTFITS = 8

/** What the table dressed a player as. Nobody picks a look: the server draws one per player and session. */
export interface TableLook extends PlayerAvatarCustomization {
  person: PlayerAvatarPerson
  /** Suit number, 0 to TABLE_OUTFITS - 1. */
  outfit: number
}

/** FNV-1a with a final mix, so names one letter apart land far apart. */
function hash(text: string): number {
  let h = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    h ^= text.charCodeAt(index)
    h = Math.imul(h, 16777619)
  }
  h ^= h >>> 16
  h = Math.imul(h, 2246822507)
  h ^= h >>> 13
  return h >>> 0
}

/** The options least used so far, in an order drawn from the seed. */
function draw<T>(options: readonly T[], seed: string, used: readonly T[]): T {
  const count = (option: T) => used.filter(other => other === option).length
  return [...options.keys()].sort((a, b) => (
    count(options[a]!) - count(options[b]!) || hash(`${seed}:${a}`) - hash(`${seed}:${b}`)
  )).map(index => options[index]!)[0]!
}

/**
 * A random look for `seed` (session and player), away from the looks already
 * at the table: a new person while one is free, and always a new outfit.
 */
export function drawTableLook(seed: string, taken: readonly TableLook[]): TableLook {
  const outfit = draw(Array.from({ length: TABLE_OUTFITS }, (_, index) => index), `${seed}:outfit`, taken.map(look => look.outfit))
  return {
    modelKey: draw(AVATAR_MODEL_KEYS, `${seed}:model`, []),
    person: draw(AVATAR_PERSON_OPTIONS, `${seed}:person`, taken.map(look => look.person)),
    outfit,
    hat: 'none',
    glasses: 'none',
    jacket: 'none',
    jacketColor: AVATAR_JACKET_COLOR_OPTIONS[outfit % AVATAR_JACKET_COLOR_OPTIONS.length]!,
    idleTell: draw(AVATAR_IDLE_TELL_OPTIONS, `${seed}:idle`, []),
    celebration: draw(AVATAR_CELEBRATION_OPTIONS, `${seed}:win`, []),
  }
}

export function sameLook(a: TableLook, b: TableLook): boolean {
  return a.person === b.person && a.outfit === b.outfit
}
