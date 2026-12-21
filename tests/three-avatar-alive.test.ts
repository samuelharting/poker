import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  ANIMATED_BONES,
  computeAvatarTargetPose,
  createAvatarAnimatorState,
  IDLE_STRETCH,
  IDLE_TV,
  updateAvatarAnimator,
  type AvatarAnimatorInput,
  type AvatarAnimatorState,
  type AvatarPose,
} from '@/components/three/avatarAnimator'
import {
  BIG_POT_BLINDS,
  neverStyle,
  parseReactionName,
  pickEveryday,
  pickReaction,
  potHeat,
  REACTION_NAMES,
  REACTION_STYLES,
  reactionName,
  type ReactionFamily,
} from '@/components/three/avatarEventReactions'
import { devSeatFlags, getSeatReactionInput, setDevReaction, updateReactionFrame } from '@/components/three/avatarReactionFeed'
import { createAvatarSocialInput } from '@/components/three/avatarReactions'
import * as THREE from 'three'

// Players alive round: game-event reactions picked the same on every client, new poses that
// never lift or tilt the cards, and every start, end and interruption blended (no pops).

const anchors = {
  railR: [0.3, 0.9, -0.9] as [number, number, number],
  railL: [-0.3, 0.9, -0.9] as [number, number, number],
  cards: [0, 0.5, -1.6] as [number, number, number],
  chest: [0, 1.1, -0.3] as [number, number, number],
  chin: [0, 1.5, -0.35] as [number, number, number],
  shoulderR: [0.25, 1.35, -0.15] as [number, number, number],
  shoulderL: [-0.25, 1.35, -0.15] as [number, number, number],
  stack: [0.5, 0.5, -1.5] as [number, number, number],
  betSpot: [0, 0.5, -2.4] as [number, number, number],
  tap: [0.15, 0.5, -1.3] as [number, number, number],
  board: [0, 0.5, -4] as [number, number, number],
  drinkRest: [-0.5, 0.5, -1.5] as [number, number, number],
}

function input(overrides: Partial<AvatarAnimatorInput> = {}): AvatarAnimatorInput {
  return {
    time: 10,
    delta: 1 / 60,
    reducedMotion: false,
    acting: false,
    folded: false,
    winner: false,
    loser: false,
    hasCards: true,
    cue: 'ready',
    cueElapsedMs: 0,
    cueActive: false,
    actionKey: '',
    playerId: 'p1',
    wagerIntensity: 0,
    lookYaw: 0,
    lookPitch: -0.035,
    tableHeat: 0,
    idleTell: 'calm',
    celebration: 'victory',
    realistic: true,
    anchors,
    ...overrides,
  }
}

const FAMILIES = Object.keys(REACTION_STYLES) as ReactionFamily[]
const PLAYERS = Array.from({ length: 24 }, (_, i) => `player-${i}`)

describe('players alive: the reaction picker', () => {
  it('is a pure function of the player and the server key (every client agrees)', () => {
    for (const family of FAMILIES) {
      for (const id of PLAYERS) {
        for (let hand = 0; hand < 12; hand += 1) {
          const a = pickReaction(family, id, `hand-${hand}`, 0.4, -1)
          const b = pickReaction(family, id, `hand-${hand}`, 0.4, -1)
          expect(a).toBe(b)
          expect(a).toBeGreaterThanOrEqual(0)
          expect(a).toBeLessThan(REACTION_STYLES[family].length)
        }
      }
    }
  })

  it('never repeats the previous style (families of three or more), and never plays a player\'s never-style', () => {
    for (const family of FAMILIES) {
      const count = REACTION_STYLES[family].length
      for (const id of PLAYERS) {
        const never = neverStyle(family, id)
        let previous = -1
        for (let hand = 0; hand < 40; hand += 1) {
          const style = pickReaction(family, id, `k${hand}`, (hand % 5) / 4, previous)
          if (count > 2) expect(style).not.toBe(previous)
          if (never >= 0) expect(style).not.toBe(never)
          previous = style
        }
      }
    }
  })

  it('varies across players and across hands (every style shows up somewhere)', () => {
    for (const family of FAMILIES) {
      const seen = new Set<number>()
      const firsts = new Set<number>()
      for (const id of PLAYERS) {
        firsts.add(pickReaction(family, id, 'hand-1', 0.5, -1))
        for (let hand = 0; hand < 20; hand += 1) seen.add(pickReaction(family, id, `hand-${hand}`, 0.5, -1))
      }
      expect(seen.size).toBe(REACTION_STYLES[family].length)
      expect(firsts.size).toBeGreaterThan(1)
    }
  })

  it('everyday picks are deterministic and never repeat back to back', () => {
    for (const id of PLAYERS) {
      let previous = -1
      for (let hand = 0; hand < 30; hand += 1) {
        const a = pickEveryday('win', id, String(hand), 4, previous)
        expect(pickEveryday('win', id, String(hand), 4, previous)).toBe(a)
        expect(a).not.toBe(previous)
        previous = a
      }
    }
  })

  it('names round-trip, and the pot heat grows with the pot', () => {
    for (const name of REACTION_NAMES) {
      const parsed = parseReactionName(name)
      expect(parsed).not.toBeNull()
      expect(reactionName(parsed!.family, parsed!.style)).toBe(name)
    }
    expect(parseReactionName('bigwin-nope')).toBeNull()
    expect(potHeat(0)).toBe(0)
    expect(potHeat(BIG_POT_BLINDS)).toBeGreaterThan(0)
    expect(potHeat(200)).toBe(1)
    expect(potHeat(60)).toBeGreaterThan(potHeat(30))
  })

  it('the animator picks the same big win and big loss on every client, whatever its local random state', () => {
    for (const id of ['ann', 'bob', 'cy', 'di']) {
      const a = createAvatarAnimatorState(id)
      const b = createAvatarAnimatorState(id)
      // Client b has been running a while: its local random sequence is somewhere else.
      for (let i = 0; i < 37; i += 1) b.random()
      for (let hand = 1; hand <= 6; hand += 1) {
        const t = 100 + hand * 30
        const shared = { handKey: String(hand), potBlinds: 80, playerId: id }
        computeAvatarTargetPose(a, input({ time: t, winner: hand % 2 === 0, loser: hand % 2 === 1, ...shared }))
        computeAvatarTargetPose(b, input({ time: t, winner: hand % 2 === 0, loser: hand % 2 === 1, ...shared }))
        expect(b.realWinBeat).toBe(a.realWinBeat)
        expect(b.loserStyle).toBe(a.loserStyle)
        computeAvatarTargetPose(a, input({ time: t + 10, playerId: id }))
        computeAvatarTargetPose(b, input({ time: t + 10, playerId: id }))
      }
    }
  })

  it('a big pot plays a big-pot style, a small pot an everyday one', () => {
    const big = createAvatarAnimatorState('p-big')
    computeAvatarTargetPose(big, input({ time: 50, winner: true, handKey: '7', potBlinds: 90, playerId: 'p-big' }))
    expect(big.realWinBeat).toBeGreaterThanOrEqual(3)
    const small = createAvatarAnimatorState('p-small')
    computeAvatarTargetPose(small, input({ time: 50, winner: true, handKey: '7', potBlinds: 4, playerId: 'p-small' }))
    expect(small.realWinBeat).toBeLessThan(4)
  })
})

/** Every new variant, as the dev hook plays it. */
const VARIANTS: { name: string; reaction: NonNullable<AvatarAnimatorInput['reaction']>; over: Partial<AvatarAnimatorInput>; seconds: number }[] = [
  ...REACTION_STYLES.bigwin.map((_, style) => ({ name: reactionName('bigwin', style), reaction: { family: 'bigwin' as const, style }, over: { winner: true }, seconds: 4 })),
  ...REACTION_STYLES.bigloss.map((_, style) => ({ name: reactionName('bigloss', style), reaction: { family: 'bigloss' as const, style }, over: { loser: true }, seconds: 5 })),
  ...REACTION_STYLES.facing.map((_, style) => ({ name: reactionName('facing', style), reaction: { family: 'facing' as const, style }, over: { acting: true }, seconds: 5 })),
  ...REACTION_STYLES.allin.map((_, style) => ({ name: reactionName('allin', style), reaction: { family: 'allin' as const, style }, over: { cue: 'all_in' as const, social: { ...createAvatarSocialInput(), allIn: true } }, seconds: 5 })),
  ...REACTION_STYLES.check.map((_, style) => ({ name: reactionName('check', style), reaction: { family: 'check' as const, style }, over: { cue: 'check' as const }, seconds: 1.5 })),
  { name: 'idle-tv', reaction: { family: 'idle', style: IDLE_TV }, over: { tvBearing: [0.7, -0.25] as const }, seconds: 5 },
  { name: 'idle-stretch', reaction: { family: 'idle', style: IDLE_STRETCH }, over: {}, seconds: 5 },
]

interface Run { poses: AvatarPose[]; state: AvatarAnimatorState }

/** Plays a variant at 60 fps from rest, then (release) drops it and lets it settle. */
function play(variant: (typeof VARIANTS)[number], options: { fps?: number; release?: number; id?: string } = {}): Run {
  const fps = options.fps ?? 60
  const id = options.id ?? 'p-alive'
  const state = createAvatarAnimatorState(id)
  const poses: AvatarPose[] = []
  const dt = 1 / fps
  let time = 20
  const frame = (over: Partial<AvatarAnimatorInput>) => {
    const pose = updateAvatarAnimator(state, input({ time, delta: dt, playerId: id, actionKey: 'act-1', ...over }))
    poses.push(structuredClone(pose))
    time += dt
  }
  for (let i = 0; i < fps; i += 1) frame({})
  const start = time
  while (time - start < variant.seconds) {
    const cueMs = (time - start) * 1000
    const cue = variant.over.cue ? { cueElapsedMs: cueMs, cueActive: cueMs < 980 } : {}
    frame({ ...variant.over, ...cue, reaction: variant.reaction })
  }
  const end = time
  while (time - end < (options.release ?? 1.5)) frame({})
  return { poses, state }
}

function maxStep(poses: AvatarPose[]) {
  let bone = 0
  let hand = 0
  for (let i = 1; i < poses.length; i += 1) {
    const a = poses[i - 1]!
    const b = poses[i]!
    for (const name of ANIMATED_BONES) {
      for (let k = 0; k < 3; k += 1) bone = Math.max(bone, Math.abs(b.bones[name][k]! - a.bones[name][k]!))
    }
    for (const key of ['handR', 'handL'] as const) {
      hand = Math.max(hand, Math.hypot(b[key][0] - a[key][0], b[key][1] - a[key][1], b[key][2] - a[key][2]))
    }
  }
  return { bone, hand }
}

describe('players alive: every variant', () => {
  // The dev quiet switch stops the random idles and fidgets, so each test sees the reaction alone.
  beforeAll(() => {
    ;(globalThis as { __animQuiet?: boolean }).__animQuiet = true
  })
  afterAll(() => {
    delete (globalThis as { __animQuiet?: boolean }).__animQuiet
  })
  for (const variant of VARIANTS) {
    it(`${variant.name}: never lifts, tilts or taps the cards (the peek rule)`, () => {
      const { poses } = play(variant)
      for (const pose of poses) {
        expect(pose.cardLift).toBe(0)
        expect(pose.cardCorner).toBe(0)
        expect(pose.cardTap).toBe(0)
        expect(pose.cardHold).toBe(0)
      }
    })

    it(`${variant.name}: hands stay between the rail and the chin (no arms overhead)`, () => {
      const { poses } = play(variant)
      for (const pose of poses) {
        expect(pose.handR[1]).toBeLessThan(anchors.chin[1] + 0.12)
        expect(pose.handL[1]).toBeLessThan(anchors.chin[1] + 0.12)
      }
    })

    it(`${variant.name}: blends in, plays and blends out with no pops (60 fps)`, () => {
      const { poses } = play(variant)
      const step = maxStep(poses)
      // A pop is a jump in one frame; the springs' top speeds are far below these.
      expect(step.bone).toBeLessThan(0.06)
      expect(step.hand).toBeLessThan(0.1)
    })

    it(`${variant.name}: also smooth at 20 fps (low tiers, half-rate seats)`, () => {
      const { poses } = play(variant, { fps: 20 })
      const step = maxStep(poses)
      expect(step.bone).toBeLessThan(0.16)
      expect(step.hand).toBeLessThan(0.3)
    })
  }

  it('the target pose eases out when a big win, a big loss or a big-bet turn ends (no step)', () => {
    for (const [over, seconds] of [[{ loser: true, potBlinds: 90, handKey: '3' }, 3], [{ winner: true, potBlinds: 90, handKey: '4' }, 3], [{ acting: true, social: { ...createAvatarSocialInput(), facingBet: 0.9 }, turnKey: '4:3' }, 3]] as const) {
      const state = createAvatarAnimatorState('p-target')
      let time = 40
      let previous: AvatarPose | null = null
      let worst = 0
      const end = 60 * (1 + seconds)
      for (let i = 0; i < 60 * (seconds + 2.5); i += 1) {
        const on = i >= 60 && i < end
        const pose = structuredClone(computeAvatarTargetPose(state, input({ time, playerId: 'p-target', ...(on ? over : {}) })))
        // From the end on: the pose eases out (the attention glances step the target by design,
        // mid-way, and the springs carry those).
        const edge = i >= end - 2 && i <= end + 50
        if (previous && edge) {
          for (const name of ['Chest', 'Head', 'Neck'] as const) {
            for (let k = 0; k < 3; k += 1) worst = Math.max(worst, Math.abs(pose.bones[name][k]! - previous.bones[name][k]!))
          }
        }
        previous = pose
        time += 1 / 60
      }
      // (A release snapped in one frame steps it by 0.06 to 0.075 rad here.)
      expect(worst).toBeLessThan(0.035)
    }
  })

  it('switching reaction mid-way (interrupt) does not pop', () => {
    const state = createAvatarAnimatorState('p-switch')
    const poses: AvatarPose[] = []
    let time = 30
    for (let i = 0; i < 60 * 6; i += 1) {
      const over: Partial<AvatarAnimatorInput> = i < 60
        ? {}
        : i < 60 * 3
          ? { acting: true, reaction: { family: 'facing', style: 2 } }
          : { winner: true, reaction: { family: 'bigwin', style: 3 } }
      poses.push(structuredClone(updateAvatarAnimator(state, input({ time, playerId: 'p-switch', ...over }))))
      time += 1 / 60
    }
    const step = maxStep(poses)
    expect(step.bone).toBeLessThan(0.06)
    expect(step.hand).toBeLessThan(0.1)
  })
})

describe('players alive: the all-in hold', () => {
  it('keeps one style for the whole hand, even as the action key changes street to street', () => {
    for (const id of PLAYERS.slice(0, 8)) {
      const state = createAvatarAnimatorState(id)
      const social = { ...createAvatarSocialInput(), allIn: true }
      let time = 10
      computeAvatarTargetPose(state, input({ time, playerId: id, handKey: '12', actionKey: `${id}:a1`, cue: 'all_in', cueActive: true, social }))
      const style = state.allInStyle
      expect(style).toBeGreaterThanOrEqual(0)
      for (const key of ['a2', 'a3', 'legacy:12:turn', 'legacy:12:river']) {
        time += 5
        computeAvatarTargetPose(state, input({ time, playerId: id, handKey: '12', actionKey: `${id}:${key}`, social }))
        expect(state.allInStyle).toBe(style)
      }
      // A client that joined late (fresh state) picks the same style for this hand.
      const late = createAvatarAnimatorState(id)
      computeAvatarTargetPose(late, input({ time, playerId: id, handKey: '12', actionKey: `${id}:legacy:12:river`, social }))
      expect(late.allInStyle).toBe(style)
    }
  })

  it('holds for 30 s with the random idles on: no idle, fidget or chip trick starts, the cards stay down', () => {
    for (const style of [0, 1]) {
      const state = createAvatarAnimatorState(`p-hold-${style}`)
      const social = { ...createAvatarSocialInput(), allIn: true }
      let time = 10
      for (let i = 0; i < 30 * 32; i += 1) {
        const cueMs = time < 11 ? (time - 10) * 1000 : 2000
        const pose = updateAvatarAnimator(state, input({
          time, delta: 1 / 30, playerId: `p-hold-${style}`, handKey: '5', actionKey: 'x', social, chipTricks: true, stackHeight: 0.12, canSip: true,
          cue: 'all_in', cueElapsedMs: cueMs, cueActive: cueMs < 980, reaction: { family: 'allin', style },
        }))
        if (state.allInHold > 0.5) {
          expect(Number.isFinite(state.bigIdleStartedAt)).toBe(false)
          expect(Number.isFinite(state.chipTrickAt)).toBe(false)
          expect(Number.isFinite(state.cardFidgetStartedAt)).toBe(false)
          expect(pose.cardLift + pose.cardCorner + pose.cardTap + pose.cardHold).toBe(0)
        }
        time += 1 / 30
      }
      expect(state.allInHold).toBeGreaterThan(0.99)
    }
  })
})

describe('players alive: the room feed', () => {
  function seat(visualSeat: number) {
    const root = new THREE.Object3D()
    root.position.set(visualSeat, 0, 3)
    root.updateMatrixWorld(true)
    return {
      visualSeat,
      isHero: false,
      root,
      anchors: { chin: [0, 1.5, -0.35] as [number, number, number] },
      animator: { bigIdleStartedAt: Number.NEGATIVE_INFINITY, bigIdleKind: -1 },
      social: createAvatarSocialInput(),
    }
  }

  it('counts the other seats in a big idle, and which idles they play', () => {
    const seats = [seat(1), seat(2), seat(3)]
    seats[0]!.animator.bigIdleStartedAt = 5
    seats[0]!.animator.bigIdleKind = 13
    seats[1]!.animator.bigIdleStartedAt = 6
    seats[1]!.animator.bigIdleKind = 18
    updateReactionFrame(seats, true)
    const third = getSeatReactionInput(seats[2]!, 10)
    expect(third.idleCrowd!.count).toBe(2)
    expect(third.idleCrowd!.kinds & (1 << 13)).not.toBe(0)
    expect(third.idleCrowd!.kinds & (1 << 18)).not.toBe(0)
    const first = getSeatReactionInput(seats[0]!, 10)
    expect(first.idleCrowd!.count).toBe(1)
    expect(first.idleCrowd!.kinds & (1 << 13)).toBe(0)
  })

  it('__react plays a forced reaction at one seat only, and stops', () => {
    const seats = [seat(1), seat(2)]
    updateReactionFrame(seats, false)
    expect(setDevReaction(2, 'bigwin-smug', 1.2)).toBe('bigwin-smug')
    const forced = getSeatReactionInput(seats[1]!, 10) as Partial<AvatarAnimatorInput>
    expect(forced.winner).toBe(true)
    expect(forced.reaction).toMatchObject({ family: 'bigwin', style: 2, elapsed: 1.2 })
    expect(devSeatFlags(2)?.winner).toBe(true)
    const other = getSeatReactionInput(seats[0]!, 10) as Partial<AvatarAnimatorInput>
    expect(other.reaction).toBeNull()
    expect('winner' in other).toBe(false)
    expect(Array.isArray(setDevReaction(2, 'bigwin-nope'))).toBe(true)
    setDevReaction(2, null)
    expect(devSeatFlags(2)).toBeNull()
    expect(getSeatReactionInput(seats[1]!, 11).reaction).toBeNull()
  })
})
