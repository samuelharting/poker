import { describe, expect, it } from 'vitest'
import {
  CARD_ART_ASPECT,
  CARD_FACE_LAYOUTS,
  PIP_PATTERNS,
  getPipPlacements,
  isCourtRank,
  isMultiColourFace,
  paintCardBack,
  paintCardFace,
  paintSidewaysCardFace,
} from '@/components/three/cardFaceArt'
import { HOLE_PRINT_STRIP } from '@/components/three/sceneTextures'

const NUMBER_RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T'] as const

/** A canvas context that accepts every call and records the text drawn on it. */
function fakeContext() {
  const texts: string[] = []
  const context = new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop]
      if (prop === 'fillText') return (text: string) => { texts.push(text) }
      return () => undefined
    },
    set(target, prop: string, value) {
      target[prop] = value
      return true
    },
  })
  return { context: context as unknown as CanvasRenderingContext2D, texts }
}

describe('the printed deck', () => {
  it('is poker size', () => {
    expect(CARD_ART_ASPECT).toBeCloseTo(3.5 / 2.5, 2)
  })

  it('prints the right number of pips on every number card', () => {
    NUMBER_RANKS.forEach((rank, index) => {
      expect(PIP_PATTERNS[rank]).toHaveLength(index + 2)
      expect(getPipPlacements(rank)).toHaveLength(index + 2)
    })
    expect(getPipPlacements('10')).toHaveLength(10)
    for (const rank of ['A', 'J', 'Q', 'K']) expect(getPipPlacements(rank)).toHaveLength(0)
  })

  it('lays the pips out the same either way up, the lower ones upside down', () => {
    for (const layout of Object.values(CARD_FACE_LAYOUTS)) {
      for (const rank of NUMBER_RANKS) {
        const pips = getPipPlacements(rank, layout)
        for (const pip of pips) {
          expect(pip.flipped).toBe(pip.y > CARD_ART_ASPECT / 2 + 1e-6)
          // Inside the card, clear of its edges.
          expect(pip.x - layout.pipSize / 2).toBeGreaterThan(0.05)
          expect(pip.x + layout.pipSize / 2).toBeLessThan(0.95)
          expect(pip.y - layout.pipSize / 2).toBeGreaterThan(0.05)
          expect(pip.y + layout.pipSize / 2).toBeLessThan(CARD_ART_ASPECT - 0.05)
        }
        // Even ranks (and every side pip) mirror through the card's centre; 3, 5 and 9 keep one pip in the middle, 7 one above it.
        if (rank !== '7') {
          for (const pip of pips) {
            const twin = pips.some(other => Math.abs(other.x - (1 - pip.x)) < 1e-6 && Math.abs(other.y - (CARD_ART_ASPECT - pip.y)) < 1e-6)
            expect(twin).toBe(true)
          }
        }
      }
    }
  })

  it('keeps the pips clear of the corner index', () => {
    for (const layout of Object.values(CARD_FACE_LAYOUTS)) {
      const beside = 'suitBeside' in layout && layout.suitBeside
      // (A peek index has the suit beside the rank: wider, and only as deep as the taller of the two.)
      const indexRight = beside ? layout.indexLeft + layout.indexWidth + layout.suitGap + layout.suitSize : layout.indexLeft + layout.indexWidth * 0.9
      const indexBottom = beside ? layout.indexTop + Math.max(layout.capHeight, layout.suitSize) : layout.indexTop + layout.capHeight + layout.suitGap + layout.suitSize
      for (const pip of getPipPlacements('T', layout)) {
        if (pip.y - layout.pipSize / 2 < indexBottom + 0.02 && pip.x - layout.pipSize / 2 < indexRight) throw new Error(`pip at ${pip.x}, ${pip.y} under the index`)
      }
    }
  })

  it('gives the board a bigger index than the hole cards, and both fit a corner', () => {
    expect(CARD_FACE_LAYOUTS.board.capHeight).toBeGreaterThan(CARD_FACE_LAYOUTS.standard.capHeight)
    for (const layout of Object.values(CARD_FACE_LAYOUTS)) {
      expect(layout.indexLeft + layout.indexWidth).toBeLessThan(0.4)
      if ('suitBeside' in layout && layout.suitBeside) {
        // The peek index lies across the top of the card, all of it inside the strip that is bent up.
        expect(layout.indexLeft + layout.indexWidth + layout.suitGap + layout.suitSize).toBeLessThan(0.72)
        expect(layout.indexTop + Math.max(layout.capHeight, layout.suitSize)).toBeLessThan(HOLE_PRINT_STRIP * CARD_ART_ASPECT - 0.06)
      } else expect(layout.indexTop + layout.capHeight + layout.suitGap + layout.suitSize).toBeLessThan(CARD_ART_ASPECT / 2)
    }
    // The hero's own cards carry the biggest, heaviest index of the deck but the board's.
    expect(CARD_FACE_LAYOUTS.hole.capHeight).toBeGreaterThan(CARD_FACE_LAYOUTS.standard.capHeight * 1.3)
    expect(CARD_FACE_LAYOUTS.hole.suitSize).toBeGreaterThan(CARD_FACE_LAYOUTS.standard.suitSize * 1.6)
  })

  it('knows the court cards and the faces printed in more than one ink', () => {
    expect(['J', 'Q', 'K'].every(isCourtRank)).toBe(true)
    expect(['A', 'T', '2'].some(isCourtRank)).toBe(false)
    expect(isMultiColourFace('K', 'hearts')).toBe(true)
    expect(isMultiColourFace('A', 'spades')).toBe(true)
    expect(isMultiColourFace('A', 'hearts')).toBe(false)
    expect(isMultiColourFace('9', 'clubs')).toBe(false)
  })

  it('prints the index in both corners, a ten as "10", and paints every face and the back without a real canvas', () => {
    for (const suit of ['clubs', 'diamonds', 'hearts', 'spades'] as const) {
      for (const rank of ['A', ...NUMBER_RANKS, 'J', 'Q', 'K']) {
        const { context, texts } = fakeContext()
        paintCardFace(context, 256, 358, rank, suit, '#111417', CARD_FACE_LAYOUTS.board)
        expect(texts.join('')).toBe(rank === 'T' ? '1010' : rank + rank)
      }
    }
    const { context } = fakeContext()
    expect(() => paintCardBack(context, 256, 358)).not.toThrow()
    // The sideways print (the Sideways peek) carries the same index, twice, and nothing else in ink.
    for (const rank of ['A', 'T', '7', 'K']) {
      const side = fakeContext()
      paintSidewaysCardFace(side.context, 256, 358, rank, 'clubs', '#111417')
      expect(side.texts.join('')).toBe(rank === 'T' ? '1010' : rank + rank)
    }
  })
})
