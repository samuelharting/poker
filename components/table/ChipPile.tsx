import { memo } from 'react'

/**
 * The 2D table's chips. The size of a pile IS the money: every chip is worth
 * the same, all red, with a few black ones on top of a big pile (the same rule
 * as the 3D stacks in components/three/personalChipStack.ts). A pile is one
 * painted element per column, so even a full table costs next to nothing.
 */

/** Chips in one buy-in. */
export const PILE_CHIPS_PER_BUY_IN = 16

export interface ChipPileColumn {
  chips: number
  /** How many of them, on top, are black. */
  black: number
}

/** The columns of a pile, tallest first. At least one chip for any money at all. */
export function getChipPile(
  amount: number,
  buyIn: number,
  { columns: maxColumns = 3, levels = 12 }: { columns?: number; levels?: number } = {}
): ChipPileColumn[] {
  if (!(amount > 0)) return []
  const ratio = amount / Math.max(1, buyIn)
  const chips = Math.min(maxColumns * levels, Math.max(1, Math.round(ratio * PILE_CHIPS_PER_BUY_IN)))
  // Up to five stand in one column; after that it grows sideways before it grows tall.
  const count = Math.min(maxColumns, chips <= 5 ? 1 : Math.max(2, Math.ceil(chips / 7)))
  const black = ratio < 1.5 ? 0 : Math.min(count * 3, Math.round((ratio - 1) * 4))
  return Array.from({ length: count }, (_, index) => ({
    chips: Math.floor(chips / count) + (index < chips % count ? 1 : 0),
    black: Math.floor(black / count) + (index < black % count ? 1 : 0),
  }))
}

export const ChipPile = memo(function ChipPile({
  amount,
  buyIn,
  columns,
  levels,
  className = '',
}: {
  amount: number
  buyIn: number
  columns?: number
  levels?: number
  className?: string
}) {
  const pile = getChipPile(amount, buyIn, { columns, levels })
  if (pile.length === 0) return null
  return (
    <span className={`chip-pile ${className}`} aria-hidden="true">
      {pile.map((column, index) => (
        <i key={index} style={{ ['--n' as string]: column.chips, ['--b' as string]: column.black }} />
      ))}
    </span>
  )
})
