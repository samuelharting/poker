'use client'

import React from 'react'
import { PEEK_STYLES_3D, PEEK_STYLE_3D_LABELS, usePeekStyle3D } from '@/lib/peekStyle'
import { SettingSegmented } from './SettingsParts'

/**
 * Settings row for the 3D table only: how your hands look at your cards.
 * The 2D table has no card setting: it always uses one plain flip.
 */
export function PeekStylePicker() {
  return <PeekStyle3DPicker />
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
