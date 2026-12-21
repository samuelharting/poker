import type { AvatarAnimatorInput } from '@/components/three/avatarAnimator'
import { REACTION_NAMES, parseReactionName } from '@/components/three/avatarEventReactions'
import type { ArmSeat } from './armRig'

/** One move to audit: how long, what goes into the animator at `t` seconds, and what to set up first. */
export interface ArmMove {
  name: string
  seconds: number
  input?: (t: number, seat: ArmSeat) => Partial<AvatarAnimatorInput>
  setup?: (seat: ArmSeat) => void
}

interface DevGlobals { __idleForce?: number; __animQuiet?: boolean; __cardRest?: number; __cardFidget?: number }
export const DEV = globalThis as DevGlobals
export function clearDev() {
  delete DEV.__idleForce
  delete DEV.__cardRest
  delete DEV.__cardFidget
  DEV.__animQuiet = true
}

const cue = (name: string, kind: AvatarAnimatorInput['cue'], wager = 0.4, setup?: ArmMove['setup']): ArmMove => ({
  name, seconds: 3, setup,
  input: t => ({ cue: t < 2.3 ? kind : 'ready', cueActive: t < 2.3, cueElapsedMs: t * 1000, actionKey: `${name}-1`, wagerIntensity: wager, folded: kind === 'fold' }),
})

const IDLES: Record<string, number> = { riffle: 4, cards: 5, look: 6, shift: 9, glance: 10, watch: 13, lean: 15, drum: 16, tv: 18, stretch: 19 }

export const ARM_MOVES: ArmMove[] = [
  ...[0, 1, 2, 3].map(kind => ({ name: `rest-${['rail', 'cup', 'protector', 'touch'][kind]}`, seconds: 6, setup: () => { DEV.__cardRest = kind } })),
  { name: 'peek', seconds: 4.5, input: t => ({ peeking: t < 2.6 }) },
  ...[0, 1, 2, 3, 4].map(kind => ({ name: `fidget-${['corner', 'tap', 'square', 'protect', 'hold'][kind]}`, seconds: 4.5, setup: () => { DEV.__cardFidget = kind } })),
  ...[0, 1].map(kind => ({ name: `chips-${['cascade', 'clicks'][kind]}`, seconds: 8, input: (_t: number, seat: ArmSeat) => { seat.state.chipTrickGrip = [seat.anchors.stack[0] - 0.2, seat.anchors.stack[1] + 0.1, seat.anchors.stack[2] + 0.1]; return { chipTricks: true } }, setup: (seat: ArmSeat) => { seat.state.chipTrickRequest = kind } })),
  ...Object.entries(IDLES).map(([name, kind]) => ({ name: `idle-${name}`, seconds: 6, input: () => ({ tvBearing: [0.5, -0.2] as never }), setup: () => { DEV.__idleForce = kind } })),
  cue('check', 'check'), cue('call', 'call', 0.2), cue('bet', 'bet', 0.4), cue('raise-big', 'raise', 1), cue('all-in', 'all_in', 1),
  ...[0, 1, 2].map(style => cue(`fold-${style}`, 'fold', 0.3, seat => { seat.state.foldStyleForce = style })),
  ...REACTION_NAMES.map(name => {
    const { family, style } = parseReactionName(name)!
    const cueKind = family === 'allin' ? 'all_in' as const : family === 'check' ? 'check' as const : null
    return {
      name, seconds: 7,
      input: (t: number) => {
        const on = t < 5.5
        return {
          reaction: on ? { family, style } as never : undefined, winner: on && family === 'bigwin', loser: on && family === 'bigloss', acting: on && family === 'facing',
          ...(cueKind ? { cue: t < 2.3 ? cueKind : 'ready' as const, cueActive: t < 2.3, cueElapsedMs: t * 1000, actionKey: `${name}-1` } : {}),
        }
      },
    }
  }),
  { name: 'win-then-bet', seconds: 6, input: t => t < 2 ? { winner: true } : t < 4.3 ? { cue: 'bet', cueActive: true, cueElapsedMs: (t - 2) * 1000, actionKey: 'wtb' } : {} },
  { name: 'peek-then-fold', seconds: 4, input: t => t < 1 ? { peeking: true } : { cue: t < 3.3 ? 'fold' : 'ready', cueActive: t < 3.3, cueElapsedMs: (t - 1) * 1000, actionKey: 'ptf', folded: true } },
  { name: 'think-then-raise', seconds: 5, input: t => t < 2 ? { acting: true } : { cue: t < 4.3 ? 'raise' : 'ready', cueActive: t < 4.3, cueElapsedMs: (t - 2) * 1000, actionKey: 'ttr' } },
  { name: 'flip-off-left', seconds: 4 }, { name: 'flip-off-right', seconds: 4 },
  { name: 'bonked', seconds: 3.4, input: t => ({ bonkElapsed: t < 2.7 ? t : null }) },
]
