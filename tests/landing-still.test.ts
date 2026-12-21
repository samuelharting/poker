import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { getShot, type Shot } from '@/components/landing-d/scene/landingShot'
import { STILL_FRAME, STILL_WINDOW, landingFirstScript, placeStill } from '@/components/landing-d/stillPlacement'

const STILLS = join(process.cwd(), 'components', 'landing-d', 'stills')

/** Where the live camera draws a point of its picture plane (in tangents), in screen pixels. */
function liveScreen(width: number, height: number, x: number, y: number) {
  const shot: Shot = { position: new THREE.Vector3(), lookAt: new THREE.Vector3(), fov: 0, fullHeight: 0, offsetY: 0 }
  getShot(width, height, shot)
  const perTangent = shot.fullHeight / (2 * Math.tan(THREE.MathUtils.degToRad(shot.fov / 2)))
  return { x: width / 2 + x * perTangent, y: shot.fullHeight / 2 - y * perTangent - shot.offsetY }
}

describe('landing still', () => {
  it('sits exactly where the live room draws the same things, so the fade never jumps', () => {
    for (const [width, height] of [[1920, 1080], [1536, 730], [1366, 650], [1440, 900], [2560, 1300], [1280, 720]] as const) {
      const placed = placeStill(width, height, STILL_FRAME, STILL_WINDOW)
      const scale = placed.width / (2 * STILL_WINDOW.x)
      for (const [x, y] of [[-0.5, 0.3], [0.5, -0.2], [0, 0]] as const) {
        const live = liveScreen(width, height, x, y)
        expect(Math.abs(placed.left + (x + STILL_WINDOW.x) * scale - live.x), `${width}x${height} x`).toBeLessThan(1.5)
        expect(Math.abs(placed.top + (STILL_WINDOW.y - y) * scale - live.y), `${width}x${height} y`).toBeLessThan(1.5)
      }
    }
  })

  it('always covers the whole screen', () => {
    for (const width of [320, 844, 1024, 1366, 1920, 3440]) {
      for (const height of [320, 390, 650, 768, 1080, 1440]) {
        const { left, top, width: w } = placeStill(width, height, STILL_FRAME, STILL_WINDOW)
        const h = (w * STILL_WINDOW.y) / STILL_WINDOW.x
        expect(left).toBeLessThanOrEqual(0.01)
        expect(top).toBeLessThanOrEqual(0.01)
        expect(left + w).toBeGreaterThanOrEqual(width - 0.01)
        expect(top + h).toBeGreaterThanOrEqual(height - 0.01)
      }
    }
  })

  it('stays small: it is the first thing everyone downloads', () => {
    for (const [file, limit] of [['desk.avif', 60], ['tall.avif', 45], ['desk-2x.avif', 90], ['desk.webp', 110], ['tall.webp', 90]] as const) {
      expect(statSync(join(STILLS, file)).size, file).toBeLessThan(limit * 1024)
    }
  })

  it('has a first script that runs on its own', () => {
    const script = landingFirstScript('http://localhost:1999/parties/main/1')
    expect(script).not.toContain('<')
    expect(() => new Function(script)).not.toThrow()
  })

  it('never loads three.js with the page itself', () => {
    for (const file of ['LandingD.tsx', 'SeatSpots.tsx', 'stillPlacement.ts', 'quiet.ts']) {
      const source = readFileSync(join(process.cwd(), 'components', 'landing-d', file), 'utf8')
      expect(source, file).not.toMatch(/^import (?!type).*(from 'three'|components\/three|\.\/scene\/)/m)
    }
  })

  it('warms the same dog file the room asks for', () => {
    const url = /DOG_MODEL_URL = '([^']+)'/.exec(readFileSync(join(process.cwd(), 'components', 'three', 'roomDogModel.ts'), 'utf8'))?.[1]
    expect(url).toBeTruthy()
    expect(readFileSync(join(process.cwd(), 'lib', 'preloadRoom3D.ts'), 'utf8')).toContain(`ROOM_DOG_MODEL = '${url}'`)
  })
})
