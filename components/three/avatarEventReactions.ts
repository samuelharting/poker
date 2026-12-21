/**
 * (Players alive round) How an opponent reacts to the big moments of a hand, picked the same way
 * on every client (the approach of avatarFoldStyles.ts: a string hash of the player and a key the
 * server gave every client, a favourite per player, a style they never use, no style twice running).
 *
 *  - bigwin:  lean back, fist clench, smug nod, rake the chips in.
 *  - bigloss: head in both hands, a stare at the board, a slow exhale, a lean back with arms crossed.
 *  - allin:   shove with conviction (then sit back, arms crossed, chin up), or nervous (then lean in,
 *             fingers drumming on the rail, glances at the cards).
 *  - facing:  facing a big bet on their turn: tank (hands clasped at the mouth, very still), chin rest,
 *             rub the back of the neck, or stare the bettor down.
 *  - check:   a knuckle knock or a two-finger tap on the felt (the action pose's own check styles).
 *
 * The animator maps each style to its pose (avatarAnimator.ts); the face director maps it to a face
 * (avatarFaceDirector.ts -> avatarFaceEmotion.ts `ctx.bodyReact`). Nothing here tilts a card: every
 * style keeps the hands off the hole cards' faces (PEEK RULE).
 *
 * Dev review: window.__react(visualSeat, 'bigwin-smug', elapsed?) in the room (avatarReactionDebug.ts).
 */

export const BIG_WIN_STYLES = ['lean', 'fist', 'smug', 'rake'] as const
export const BIG_LOSS_STYLES = ['headhands', 'stare', 'exhale', 'crossed'] as const
export const ALL_IN_STYLES = ['conviction', 'nervous'] as const
export const FACING_STYLES = ['tank', 'chin', 'neck', 'stare'] as const
export const CHECK_STYLES = ['knuckle', 'tap'] as const

export type ReactionFamily = 'bigwin' | 'bigloss' | 'allin' | 'facing' | 'check'

export const REACTION_STYLES: Record<ReactionFamily, readonly string[]> = {
  bigwin: BIG_WIN_STYLES,
  bigloss: BIG_LOSS_STYLES,
  allin: ALL_IN_STYLES,
  facing: FACING_STYLES,
  check: CHECK_STYLES,
}

/** Every reaction by its dev name ('bigwin-smug', ...). */
export const REACTION_NAMES: readonly string[] = (Object.keys(REACTION_STYLES) as ReactionFamily[])
  .flatMap(family => REACTION_STYLES[family].map(style => `${family}-${style}`))

export function parseReactionName(name: string): { family: ReactionFamily; style: number } | null {
  const dash = name.indexOf('-')
  if (dash < 0) return null
  const family = name.slice(0, dash) as ReactionFamily
  const styles = REACTION_STYLES[family]
  if (!styles) return null
  const style = styles.indexOf(name.slice(dash + 1))
  return style < 0 ? null : { family, style }
}

export function reactionName(family: ReactionFamily, style: number): string {
  const styles = REACTION_STYLES[family]
  return `${family}-${styles[style] ?? styles[0]}`
}

/** Win styles by index (the animator's realistic win beats 5 and 6 are the new smug nod and the big rake). */
export const WIN_LEAN = 0
export const WIN_FIST = 1
export const WIN_SMUG = 2
export const WIN_RAKE = 3
export const LOSS_HEADHANDS = 0
export const LOSS_STARE = 1
export const LOSS_EXHALE = 2
export const LOSS_CROSSED = 3
export const ALLIN_CONVICTION = 0
export const ALLIN_NERVOUS = 1
export const FACING_TANK = 0
export const FACING_CHIN = 1
export const FACING_NECK = 2
export const FACING_STARE = 3
export const CHECK_KNUCKLE = 0
export const CHECK_TAP = 1

/** A pot this big (in big blinds) or bigger is a big pot: the big win and big loss reactions play. */
export const BIG_POT_BLINDS = 24
/** A call this big (0..1, the social feed's facingBet: log of the call over the big blind) is a big bet to face. */
export const BIG_BET_FACING = 0.45

/** 0..1 from a string (FNV-1a with a murmur3 finaliser: nearby keys land far apart). Same as avatarFoldStyles. */
export function reactionHash(text: string) {
  let h = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    h ^= text.charCodeAt(index)
    h = Math.imul(h, 16777619)
  }
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** Per family, a gentle lean for a hotter moment (0..1 heat): which styles get likelier. */
const HEAT_FAVOURS: Record<ReactionFamily, readonly number[]> = {
  // A monster pot: the fist and the rake.
  bigwin: [WIN_FIST, WIN_RAKE],
  // A brutal loss: head in hands and the stare.
  bigloss: [LOSS_HEADHANDS, LOSS_STARE],
  // A huge shove (most of a deep stack): nerves.
  allin: [ALLIN_NERVOUS],
  // A huge bet to call: the tank and the stare down.
  facing: [FACING_TANK, FACING_STARE],
  check: [],
}

/**
 * Which style this reaction gets. The same on every client: from the player and the event's own key
 * (a server value: the hand number, the action key). Each player has a favourite (three times as
 * likely) and, in families of three or more, a style they never use; `heat` (0..1) makes the
 * family's intense styles likelier. In families of three or more, never the same style twice in
 * a row for one player (`previous`, -1 for none); a two-style family ignores `previous` (it would
 * only alternate, and a client that missed a hand would stay out of step). A family of one style
 * always gets it.
 */
export function pickReaction(family: ReactionFamily, playerId: string, eventKey: string, heat: number, previous: number): number {
  const count = REACTION_STYLES[family].length
  if (count <= 1) return 0
  if (count < 3) previous = -1
  const favourite = Math.floor(reactionHash(`${family}-fav:${playerId}`) * count)
  const never = count >= 3
    ? (favourite + 1 + Math.floor(reactionHash(`${family}-never:${playerId}`) * (count - 1))) % count
    : -1
  const h = Math.max(0, Math.min(1, heat))
  const favours = HEAT_FAVOURS[family]
  let total = 0
  const weights = PICK_WEIGHTS
  for (let style = 0; style < count; style += 1) {
    let weight = style === previous || style === never ? 0 : style === favourite ? 3 : 1
    if (weight > 0 && favours.includes(style)) weight *= 1 + 1.5 * h
    weights[style] = weight
    total += weight
  }
  if (total <= 0) return (Math.max(0, previous) + 1) % count
  let roll = reactionHash(`${family}:${playerId}:${eventKey}`) * total
  for (let style = 0; style < count; style += 1) {
    roll -= weights[style]!
    if (roll < 0) return style
  }
  for (let style = 0; style < count; style += 1) if (weights[style]! > 0) return style
  return 0
}
const PICK_WEIGHTS: number[] = [0, 0, 0, 0, 0, 0, 0, 0]

/** This player's style they never use in a family (-1 if the family is too small to drop one). For tests. */
export function neverStyle(family: ReactionFamily, playerId: string): number {
  const count = REACTION_STYLES[family].length
  if (count < 3) return -1
  const favourite = Math.floor(reactionHash(`${family}-fav:${playerId}`) * count)
  return (favourite + 1 + Math.floor(reactionHash(`${family}-never:${playerId}`) * (count - 1))) % count
}

/**
 * The smaller, everyday versions (a small pot won or lost, a small bet faced) picked the same way
 * from the animator's older styles, so nothing about a hand ever depends on a client's own clock.
 * `count` options, never `previous` twice running.
 */
export function pickEveryday(salt: string, playerId: string, eventKey: string, count: number, previous: number): number {
  if (count <= 1) return 0
  const favourite = Math.floor(reactionHash(`${salt}-fav:${playerId}`) * count)
  let total = 0
  for (let style = 0; style < count; style += 1) total += style === previous ? 0 : style === favourite ? 2.5 : 1
  let roll = reactionHash(`${salt}:${playerId}:${eventKey}`) * total
  for (let style = 0; style < count; style += 1) {
    const weight = style === previous ? 0 : style === favourite ? 2.5 : 1
    roll -= weight
    if (roll < 0) return style
  }
  return (Math.max(0, previous) + 1) % count
}

/** 0..1 how big a pot is from its size in big blinds (0 under 8 bb, 1 from about 120 bb). */
export function potHeat(potBlinds: number) {
  if (!(potBlinds > 0)) return 0
  return Math.max(0, Math.min(1, Math.log2(potBlinds / 8) / Math.log2(15)))
}
