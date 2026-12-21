import * as THREE from 'three'
import type { AvatarAnimatorInput } from './avatarAnimator'
import { parseReactionName, REACTION_NAMES, type ReactionFamily } from './avatarEventReactions'
import type { AvatarSocialInput } from './avatarReactions'
import type { Vec3 } from './pokerActionPose'
import { ACTION_ANIMATION_DURATION_MS } from './pokerActionPose'

/**
 * (Players alive round) Room-side feed for the event reactions (avatarEventReactions.ts) and the
 * idle life. Once per frame (updateReactionFrame) it notes which big idles are playing at which
 * seat, so only a couple of seats idle at once and never the same idle (avatarAnimator
 * IDLE_CROWD_MAX), and where the wall TV is from each seat. Per seat (getSeatReactionInput) it
 * hands the animator the server keys, the pot size, the TV bearing and the idle crowd. No
 * allocation per frame.
 *
 * Dev review: window.__react(visualSeat, name, elapsed?) plays a reaction at that seat now (names
 * in window.__reactNames, e.g. 'bigwin-smug', 'bigloss-stare', 'allin-nervous', 'facing-neck',
 * 'check-tap', 'idle-tv', 'idle-stretch'), on its own clock, or pinned at `elapsed` seconds for
 * stills; __react(seat, null) stops it. Works under __animQuiet and __hold.
 */

/** The bits of a seat runtime the feed reads (SeatRuntime satisfies this structurally). */
export interface ReactionFeedSeat {
  visualSeat: number
  isHero: boolean
  root: THREE.Object3D
  anchors: { chin: Vec3 }
  animator: { bigIdleStartedAt: number; bigIdleKind: number }
  social: AvatarSocialInput
}

type FeedInput = Pick<AvatarAnimatorInput, 'handKey' | 'turnKey' | 'potBlinds' | 'tvBearing' | 'idleCrowd' | 'reaction'>
type DevInput = FeedInput & Pick<AvatarAnimatorInput, 'winner' | 'loser' | 'acting' | 'cue' | 'cueElapsedMs' | 'cueActive' | 'peeking'>

/** The wall TV's screen (roomTv.ts, world space). */
export const TV_WORLD = new THREE.Vector3(3.0, 5.25, -9.45)
/** Past this much head turn the TV is behind the player: no TV idle there. */
const TV_MAX_YAW = 1.25

interface SeatFeed {
  base: FeedInput
  dev: DevInput
  devReaction: NonNullable<AvatarAnimatorInput['reaction']>
  crowd: { count: number; kinds: number }
  tv: [number, number]
  tvSeat: number
  tvOk: boolean
  ownKind: number
}

const feeds = new WeakMap<ReactionFeedSeat, SeatFeed>()
const table = { count: 0, kinds: 0, tvOn: false }
/** How many seats play each big idle kind this frame. */
const kindCount = new Uint8Array(32)
const inverse = new THREE.Matrix4()
const local = new THREE.Vector3()

function feedOf(seat: ReactionFeedSeat): SeatFeed {
  const known = feeds.get(seat)
  if (known) return known
  const feed: SeatFeed = {
    base: { handKey: '', turnKey: '', potBlinds: 0, tvBearing: null, idleCrowd: null, reaction: null },
    dev: { handKey: '', turnKey: '', potBlinds: 0, tvBearing: null, idleCrowd: null, reaction: null, winner: false, loser: false, acting: false, cue: 'ready', cueElapsedMs: 0, cueActive: false, peeking: false },
    devReaction: { family: 'bigwin', style: 0 },
    crowd: { count: 0, kinds: 0 },
    tv: [0, 0],
    tvSeat: -1,
    tvOk: false,
    ownKind: -1,
  }
  feeds.set(seat, feed)
  return feed
}

/** Once per frame, before the seats animate: the idle crowd and (when the TV is on) the bearings. */
export function updateReactionFrame(seats: Iterable<ReactionFeedSeat>, tvOn: boolean) {
  table.count = 0
  table.kinds = 0
  table.tvOn = tvOn
  kindCount.fill(0)
  for (const seat of seats) {
    const feed = feedOf(seat)
    feed.ownKind = -1
    if (seat.isHero) continue
    if (Number.isFinite(seat.animator.bigIdleStartedAt)) {
      const kind = seat.animator.bigIdleKind
      feed.ownKind = kind
      table.count += 1
      if (kind >= 0 && kind < 31) {
        table.kinds |= 1 << kind
        kindCount[kind] += 1
      }
    }
    // The TV bearing only changes when the seat moves (a new visual seat): measured then.
    if (tvOn && feed.tvSeat !== seat.visualSeat) {
      seat.root.updateWorldMatrix(true, false)
      inverse.copy(seat.root.matrixWorld).invert()
      local.copy(TV_WORLD).applyMatrix4(inverse)
      const chin = seat.anchors.chin
      const dx = local.x - chin[0]
      const dz = local.z - (chin[2] + 0.26)
      // Seat space: the table is toward -z; yaw is positive to the player's left (as in avatarLook).
      const yaw = Math.atan2(-dx, -dz)
      const pitch = Math.atan2(chin[1] + 0.11 - local.y, Math.hypot(dx, dz))
      feed.tv[0] = yaw
      feed.tv[1] = pitch
      feed.tvOk = Math.abs(yaw) <= TV_MAX_YAW && Number.isFinite(pitch)
      feed.tvSeat = seat.visualSeat
    }
  }
}

/** Per seat, per frame: spread last into the animator input (a dev reaction also sets winner / loser / acting / the cue). */
export function getSeatReactionInput(seat: ReactionFeedSeat, time: number): FeedInput {
  const feed = feedOf(seat)
  const dev = devReactions.size > 0 ? devReactions.get(seat.visualSeat) : undefined
  const input = dev ? feed.dev : feed.base
  const social = seat.social
  input.handKey = social.handKey
  input.turnKey = social.turnKey
  input.potBlinds = social.potBlinds
  input.tvBearing = table.tvOn && feed.tvOk ? feed.tv : null
  // Everyone else's idles: this seat's own is not part of its crowd (unless another seat plays the same one).
  const own = feed.ownKind
  const ownBit = own >= 0 && own < 31 ? 1 << own : 0
  feed.crowd.count = table.count - (own >= 0 ? 1 : 0)
  feed.crowd.kinds = ownBit && kindCount[own]! <= 1 ? table.kinds & ~ownBit : table.kinds
  input.idleCrowd = feed.crowd
  input.reaction = null
  if (dev) applyDevReaction(feed, dev, time)
  return input
}

// ---- dev review: window.__react(visualSeat, name, elapsed?) ----

interface DevReaction {
  family: ReactionFamily | 'idle'
  style: number
  startedAt: number
  elapsed: number | undefined
}

const devReactions = new Map<number, DevReaction>()
/** Idle names for __react(seat, 'idle-...'): the animator's big idle kinds. */
const IDLE_NAMES: Record<string, number> = { riffle: 4, cards: 5, look: 6, scratch: 7, restack: 8, shift: 9, glance: 10, chin: 11, knuckles: 12, watch: 13, lean: 15, drum: 16, square: 17, tv: 18, stretch: 19 }

const devFlags = { winner: false, loser: false, acting: false, cue: null as string | null }
/** The flags a dev reaction gives this seat (the face director plays along), or null when none plays. */
export function devSeatFlags(visualSeat: number): Readonly<typeof devFlags> | null {
  if (devReactions.size === 0) return null
  const dev = devReactions.get(visualSeat)
  if (!dev) return null
  devFlags.winner = dev.family === 'bigwin'
  devFlags.loser = dev.family === 'bigloss'
  devFlags.acting = dev.family === 'facing'
  devFlags.cue = dev.family === 'allin' ? 'all_in' : dev.family === 'check' ? 'check' : null
  return devFlags
}

/** True while a dev reaction plays at this seat (the room keeps it at full rate). */
export function seatHasDevReaction(visualSeat: number) {
  return devReactions.size > 0 && devReactions.has(visualSeat)
}

function applyDevReaction(feed: SeatFeed, dev: DevReaction, time: number) {
  const input = feed.dev
  // A live reaction plays from the frame it is first seen (the room's clock).
  if (!Number.isFinite(dev.startedAt)) dev.startedAt = time
  const elapsed = dev.elapsed ?? time - dev.startedAt
  const reaction = feed.devReaction
  reaction.family = dev.family
  reaction.style = dev.style
  reaction.elapsed = dev.elapsed
  input.reaction = reaction
  input.winner = dev.family === 'bigwin'
  input.loser = dev.family === 'bigloss'
  input.acting = dev.family === 'facing'
  // (A bot's real peek would take both hands to the cards over the pose under review.)
  input.peeking = false
  if (dev.family === 'allin' || dev.family === 'check') {
    input.cue = dev.family === 'allin' ? 'all_in' : 'check'
    input.cueElapsedMs = Math.max(0, elapsed * 1000)
    input.cueActive = elapsed * 1000 < ACTION_ANIMATION_DURATION_MS
  } else {
    input.cue = 'ready'
    input.cueElapsedMs = 0
    input.cueActive = false
  }
}

/** All the names __react takes. */
export function devReactionNames(): readonly string[] {
  return [...REACTION_NAMES, ...Object.keys(IDLE_NAMES).map(key => `idle-${key}`)]
}

/** Starts (or with null stops) a dev reaction at a visual seat. Returns the name played, or the names it takes. */
export function setDevReaction(visualSeat: number, name: string | null, elapsed?: number): string | readonly string[] {
  if (name === null) {
    devReactions.delete(visualSeat)
    return 'stopped'
  }
  let family: DevReaction['family']
  let style: number
  if (name.startsWith('idle-')) {
    const kind = IDLE_NAMES[name.slice(5)]
    if (kind === undefined) return devReactionNames()
    family = 'idle'
    style = kind
  } else {
    const parsed = parseReactionName(name)
    if (!parsed) return devReactionNames()
    family = parsed.family
    style = parsed.style
  }
  const previous = devReactions.get(visualSeat)
  const same = previous !== undefined && previous.family === family && previous.style === style
  devReactions.set(visualSeat, {
    family,
    style,
    startedAt: same ? previous.startedAt : Number.NaN,
    elapsed: typeof elapsed === 'number' && Number.isFinite(elapsed) ? Math.max(0, elapsed) : undefined,
  })
  return name
}

if (process.env.NODE_ENV !== 'production' && typeof window !== 'undefined') {
  const target = window as unknown as { __react?: unknown; __reactNames?: unknown }
  target.__react = (visualSeat: number, name: string | null, elapsed?: number) => setDevReaction(visualSeat, name, elapsed)
  target.__reactNames = devReactionNames()
}
