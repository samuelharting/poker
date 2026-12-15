'use client'

import clsx from 'clsx'
import React, { useEffect, useState } from 'react'
import { PlayingCard } from '@/components/ui/PlayingCard'
import type { Card } from '@/lib/poker/types'
import { PEEK_STYLES, PEEK_STYLES_3D, PEEK_STYLE_3D_LABELS, PEEK_STYLE_LABELS, usePeekStyle, usePeekStyle3D, type PeekStyle } from '@/lib/peekStyle'
import { SettingSegmented } from './SettingsParts'

const PREVIEW_CARDS: Card[] = [
  { rank: 'A', suit: 'spades' },
  { rank: 'K', suit: 'hearts' },
]

/** Settings rows: pick how your cards animate when you look at them (2D), and how your hands look at them (3D). */
export function PeekStylePicker() {
  return (
    <>
      <PeekStyle2DPicker />
      <PeekStyle3DPicker />
    </>
  )
}

/** 3D room: how your own hands look at your cards. */
function PeekStyle3DPicker() {
  const [style, setStyle] = usePeekStyle3D()

  return (
    <div className="sm-row sm-row-stack">
      <div className="sm-row-text">
        <div className="sm-row-label">How you look at your cards in 3D</div>
        <div className="sm-row-help">{PEEK_STYLE_3D_LABELS[style].blurb}.</div>
      </div>
      <div className="sm-row-control">
        <SettingSegmented
          label="3D card peek style"
          value={style}
          options={PEEK_STYLES_3D.map(option => ({
            value: option,
            label: PEEK_STYLE_3D_LABELS[option].name,
            dataAttr: { 'data-peek-style-3d-option': option },
          }))}
          onChange={setStyle}
        />
      </div>
    </div>
  )
}

function PeekStyle2DPicker() {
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
