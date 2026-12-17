'use client'

import type { ComponentProps } from 'react'
import { DrinkControls } from './DrinkControls'
import { DrinkToasts } from './DrinkToasts'
import { DrunkVisionLayer } from './DrunkVisionLayer'
import { FunLayer } from './FunLayer'

type DesktopFunLayersProps = ComponentProps<typeof FunLayer>

/**
 * Everything the desktop 3D table adds on top of play: drunk vision, the
 * mushroom layer, the drink buttons and the drink toasts. Phones and the 2D
 * table never show any of it, so the room page loads this file as its own
 * chunk (next/dynamic) only when the 3D table is on screen.
 */
export function DesktopFunLayers(props: DesktopFunLayersProps) {
  return (
    <>
      <DrunkVisionLayer />
      <FunLayer {...props} />
      {props.tableState.funModeEnabled !== false && (
        <DrinkControls variant="desktop" handNumber={props.tableState.handNumber} />
      )}
      <DrinkToasts />
    </>
  )
}
