import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { BOARD_CARD_DEPTH, BOARD_CARD_TILT, BOARD_CARD_WIDTH, BOARD_XS, BOARD_Z, FELT_TOP_Y } from '@/components/three/tableArt'
import { TABLE_FELT_SEMI_AXIS_Z, TABLE_POT_POSITION, TABLE_POT_RADIUS_Z } from '@/components/three/tableWagerLayout'

/** The seat camera the first-person view is framed from (see DesktopPokerRoom3D). */
const CAMERA = { y: 1.95, z: 6.05 }

/** How steeply the camera looks down at a point in the table's centre plane (bigger = lower on screen). */
const drop = (y: number, z: number) => (CAMERA.y - y) / (CAMERA.z - z)

function fakeCanvas() {
  const context = new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop]
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop() {} })
      return () => {}
    },
    set(target, prop: string, value) {
      target[prop] = value
      return true
    },
  })
  return { width: 0, height: 0, getContext: () => context, style: {} }
}

beforeAll(() => {
  vi.stubGlobal('document', { createElement: () => fakeCanvas(), documentElement: {} })
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }))
})
afterAll(() => vi.unstubAllGlobals())

describe('community cards lie low on the felt', () => {
  const topY = FELT_TOP_Y + BOARD_CARD_DEPTH * Math.sin(BOARD_CARD_TILT)
  const topZ = BOARD_Z - (BOARD_CARD_DEPTH / 2) * Math.cos(BOARD_CARD_TILT)

  it('lean only a little toward the seated player (they used to stand at 50 degrees)', () => {
    expect(BOARD_CARD_TILT).toBeGreaterThan(0.25)
    expect(BOARD_CARD_TILT).toBeLessThan(0.48)
    // A card's raised edge is lower than a seated opponent's chips are tall.
    expect(topY - FELT_TOP_Y).toBeLessThan(0.45)
  })

  it('do not wall off the far seats: the far rail, hands, chips and peek badges show over their tops', () => {
    // Where the far players' hands and stacks are: the far edge of the felt.
    const farRail = drop(FELT_TOP_Y + 0.05, -TABLE_FELT_SEMI_AXIS_Z)
    expect(drop(topY, topZ)).toBeGreaterThan(farRail + 0.008)
    // And most of the far middle seats' own cards (lying a little inside the rail) too.
    const farCards = drop(FELT_TOP_Y + 0.02, -TABLE_FELT_SEMI_AXIS_Z + 0.42)
    expect(drop(topY, topZ)).toBeGreaterThan(farCards - 0.004)
  })

  it('still read from the seat: seen at well over twice the height of a card lying flat', () => {
    const lookDown = Math.atan(drop(FELT_TOP_Y, BOARD_Z))
    expect(Math.sin(lookDown + BOARD_CARD_TILT) / Math.sin(lookDown)).toBeGreaterThan(2.2)
  })

  it('stay clear of the pot and inside the middle of the table', () => {
    const footZ = BOARD_Z + (BOARD_CARD_DEPTH / 2) * Math.cos(BOARD_CARD_TILT)
    expect(TABLE_POT_POSITION[2] - TABLE_POT_RADIUS_Z - 0.13).toBeGreaterThan(footZ)
    expect(BOARD_XS[4]! + BOARD_CARD_WIDTH / 2).toBeLessThan(2.2)
    // Cards do not touch each other.
    expect(BOARD_XS[1]! - BOARD_XS[0]!).toBeGreaterThan(BOARD_CARD_WIDTH + 0.04)
  })

  it('are printed with the larger board index, hole cards with the regular one', async () => {
    const { createCardMesh, setCardFace } = await import('@/components/three/cardMeshes')
    const { getBoardCardFaceTexture, getCardFaceTexture } = await import('@/components/three/sceneTextures')
    const board = createCardMesh(BOARD_CARD_WIDTH)
    board.boardPrint = true
    const hole = createCardMesh(0.4)
    setCardFace(board, { rank: 'T', suit: 'hearts' }, 'two')
    setCardFace(hole, { rank: 'T', suit: 'hearts' }, 'two')
    expect(board.faceMaterial.map).toBe(getBoardCardFaceTexture('T', 'hearts', 'two'))
    expect(hole.faceMaterial.map).toBe(getCardFaceTexture('T', 'hearts', 'two'))
    expect(board.faceMaterial.map).not.toBe(hole.faceMaterial.map)
    // Four-color suits swap the board's print too.
    setCardFace(board, { rank: 'T', suit: 'hearts' }, 'four')
    expect(board.faceMaterial.map).toBe(getBoardCardFaceTexture('T', 'hearts', 'four'))
    // Face down, a board card is a card back like any other.
    setCardFace(board, null)
    expect(board.face).toBeNull()
  })
})
