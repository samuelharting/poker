import { PlayingCard } from '@/components/ui/PlayingCard'
import type { Card } from '@/lib/poker/types'

const HAND: Card[] = [
  { rank: 'A', suit: 'spades' },
  { rank: 'K', suit: 'hearts' },
]

// Stills of the real 3D room (scripts: taken from the running app, hero seat,
// HUD hidden), 16:10, as responsive webp. Width and height are set so the box
// is reserved before the image arrives.
const SHOTS = {
  turn: 'room-turn',
  flop: 'room-flop',
} as const
const WIDTHS = [640, 960, 1440]

function srcSet(name: string) {
  return WIDTHS.map(width => `/landing/${name}-${width}.webp ${width}w`).join(', ')
}

// The stills drift at up to 1.13x, so ask for a little more than the box width.
const SIZES = '(min-width: 960px) 700px, (min-width: 600px) 600px, 115vw'

/**
 * Landing hero: two stills of the 3D room crossfading under a slow drift and a
 * soft light sweep, with your hole cards dealt and flipped in the game's own
 * card art. CSS only (transform and opacity), no three.js. Stops for reduced
 * motion. The compact version (join gate) shows the still and the cards only.
 */
export function TablePreview({ compact = false }: { compact?: boolean }) {
  return (
    <div className="lp-scene" data-compact={compact ? 'true' : undefined} aria-hidden="true">
      <div className="lp-shot">
        <img
          className="lp-shot-img is-base"
          src={`/landing/${SHOTS.turn}-960.webp`}
          srcSet={srcSet(SHOTS.turn)}
          sizes={SIZES}
          width={1600}
          height={1000}
          alt=""
          decoding="async"
          fetchPriority="high"
          draggable={false}
        />
        {!compact && (
          <img
            className="lp-shot-img is-alt"
            src={`/landing/${SHOTS.flop}-960.webp`}
            srcSet={srcSet(SHOTS.flop)}
            sizes={SIZES}
            width={1600}
            height={1000}
            alt=""
            decoding="async"
            loading="lazy"
            draggable={false}
          />
        )}
        <span className="lp-shot-sweep" />
        <span className="lp-shot-shade" />
      </div>
      <div className="lp-deal">
        {HAND.map((card, index) => (
          <div key={`${card.rank}${card.suit}`} className="lp-deal-card" data-i={index}>
            <PlayingCard card={card} size="xl" />
          </div>
        ))}
      </div>
    </div>
  )
}
