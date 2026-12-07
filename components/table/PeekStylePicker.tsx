'use client'

import clsx from 'clsx'
import React, { useEffect, useState } from 'react'
import { PlayingCard } from '@/components/ui/PlayingCard'
import type { Card } from '@/lib/poker/types'
import { PEEK_STYLES, PEEK_STYLE_LABELS, usePeekStyle, useTwoDCardsFaceUp, type PeekStyle } from '@/lib/peekStyle'
import { SettingSegmented } from './SettingsParts'

const PREVIEW_CARDS: Card[] = [
  { rank: 'A', suit: 'spades' },
  { rank: 'K', suit: 'hearts' },
]

/** Settings row: pick how your cards animate when you look at them. */
export function PeekStylePicker() {
  const [style, setStyle] = usePeekStyle()

  return (
    <div className="sm-row sm-row-stack sm-peek-row">
      <div className="sm-peek-head">
        <div className="sm-row-text">
          <div className="sm-row-label">How your cards flip up</div>
          <div className="sm-row-help">{PEEK_STYLE_LABELS[style].blurb}.</div>
        </div>
        <PeekStylePreview key={style} style={style} />
      </div>
      <div className="sm-row-control">
        <SettingSegmented
          label="Card peek style"
          value={style}
          options={PEEK_STYLES.map(option => ({
            value: option,
            label: PEEK_STYLE_LABELS[option].name,
            dataAttr: { 'data-peek-style-option': option },
          }))}
          onChange={setStyle}
        />
      </div>
    </div>
  )
}

/** Settings row (2D table): your own cards face-up, or hidden until you peek. */
export function TwoDCardsFaceUpSetting() {
  const [faceUp, setFaceUp] = useTwoDCardsFaceUp()

  return (
    <div className="sm-row sm-row-stack">
      <div className="sm-row-text">
        <div className="sm-row-label">Your cards on the 2D table</div>
        <div className="sm-row-help">
          {faceUp ? 'Always face up, like PokerNow.' : 'Face down. Tap or hold them to peek.'}
        </div>
      </div>
      <div className="sm-row-control">
        <SettingSegmented
          label="Your cards on the 2D table"
          value={faceUp ? 'up' : 'hidden'}
          options={[
            { value: 'up', label: 'Face up' },
            { value: 'hidden', label: 'Hidden (peek)' },
          ]}
          onChange={value => setFaceUp(value === 'up')}
        />
      </div>
    </div>
  )
}

/** A tiny pair of cards that plays the chosen reveal on a loop (tap to replay). */
function PeekStylePreview({ style }: { style: PeekStyle }) {
  const [up, setUp] = useState(false)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const loop = (next: boolean) => {
      setUp(next)
      timer = setTimeout(() => loop(!next), next ? 1400 : 900)
    }
    timer = setTimeout(() => loop(true), 250)
    return () => clearTimeout(timer)
  }, [])

  return (
    <div className="peek-style-preview" aria-hidden="true">
      <div
        className={clsx('own-card-row', 'is-concealed', up && 'is-peeking', up && 'is-peek-held')}
        data-peek-style={style}
      >
        {PREVIEW_CARDS.map((card, index) => (
          <div
            key={`${card.rank}-${card.suit}`}
            className={clsx('own-card-slot', index === 0 ? 'own-card-slot-left' : 'own-card-slot-right')}
          >
            <div className="own-card-peek">
              <div className="own-card-peek-body">
                <div className="own-card-peek-turn">
                  <div className="own-card-peek-face">
                    <PlayingCard card={card} size="xl" animateIn={false} />
                  </div>
                  <span className="own-card-peek-shade" />
                  <div className="own-card-cover">
                    <div className="own-card-cover-curl">
                      <div className="own-card-cover-back" />
                      <span className="own-card-cover-sheen" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
