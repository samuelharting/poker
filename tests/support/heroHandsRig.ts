import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import { vi } from 'vitest'
import { parseGltf } from '@/components/three/gltfLoader'
import { DESKTOP_CAMERA_FRAMING } from '@/components/three/cameraFraming'
import { createRealisticHandSource, type RealisticHandSource } from '@/components/three/firstPersonHandRealistic'
import { buildHeroHand, createFirstPersonHands, getHeroHandSite, installHeroHand, updateHeroHands, type FirstPersonHands, type HeroHandsFrame, type HeroHandsSceneLike, type HeroWagerLike } from '@/components/three/firstPersonHands'
import { getTableWagerAnchor } from '@/components/three/tableWagerLayout'
import type { RocketboxAvatarModelId } from '@/components/three/avatarModelCatalog'
import type { ThreeActionCue } from '@/components/three/tableViewModel'

/**
 * The hero's real rig, run headless: the real body's hand mesh, the real pose code, springs and
 * placement (updateHeroHands), with a stand-in room (the camera, the stack, the betting spot).
 */
const noDrawing: unknown = new Proxy(function () {}, { get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : noDrawing), set: () => true, apply: () => noDrawing })
function stubDocument() {
  const canvas = () => ({ width: 1, height: 1, style: {}, getContext: () => noDrawing, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('document', { createElement: canvas, createElementNS: canvas })
}

export function stubLoaders() {
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
}

const sources = new Map<string, RealisticHandSource>()
export async function loadHandSource(person: RocketboxAvatarModelId): Promise<RealisticHandSource> {
  const known = sources.get(person)
  if (known) return known
  stubDocument()
  const buffer = readFileSync(path.resolve(__dirname, `../../public/models/avatars/rocketbox/${person}.glb`))
  const gltf = await parseGltf(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))
  const source = createRealisticHandSource(gltf.scene)!
  sources.set(person, source)
  return source
}

export interface HeroRig {
  hands: FirstPersonHands
  camera: THREE.PerspectiveCamera
  scene: HeroHandsSceneLike
  wager: HeroWagerLike
  time: number
  seat: { peeking: boolean }
  /** What the room hands the rig every frame (its cards, whose turn it is...). */
  frame: HeroHandsFrame
  /** One frame: what is forced on the hands (a cue on its own clock), or null for the rest. */
  step: (dt: number, force?: Partial<NonNullable<FirstPersonHands['debugForce']>> | null) => void
  /** A finger site on the screen (NDC). */
  site: (side: 1 | -1, site: Parameters<typeof getHeroHandSite>[2]) => THREE.Vector3
  world: (side: 1 | -1, site: Parameters<typeof getHeroHandSite>[2]) => THREE.Vector3
}

const WIDTH = 1920
const HEIGHT = 1080

export async function createHeroRig(person: RocketboxAvatarModelId = 'male-adult-12', stack: readonly [number, number, number] = [0.95, 0.4, 2.86]): Promise<HeroRig> {
  const source = await loadHandSource(person)
  const camera = new THREE.PerspectiveCamera(DESKTOP_CAMERA_FRAMING.fov, WIDTH / HEIGHT, 0.1, 60)
  camera.position.set(...DESKTOP_CAMERA_FRAMING.position)
  camera.lookAt(...DESKTOP_CAMERA_FRAMING.lookAt)
  camera.updateMatrixWorld()
  const hands = createFirstPersonHands(camera)
  const { geometry, shape } = buildHeroHand(source, person, new Float32Array(source.position.length / 3).fill(1))
  installHeroHand(hands, geometry, shape)
  hands.realisticPerson = person
  hands.realisticReady = true
  const target = getTableWagerAnchor(0)
  const wager: HeroWagerLike = { start: new THREE.Vector3(...stack), target: new THREE.Vector3(...target), yaw: 0, layoutCount: 6, chipBasePositions: Array.from({ length: 6 }, () => ({ x: 0, z: 0 })) }
  const pot = { group: new THREE.Group(), payoutTargets: [new THREE.Vector3(...stack)], payoutRaked: [true] }
  pot.group.position.set(0, 0.4, 0.86)
  const seat = { playerId: 'me', root: new THREE.Group(), isHero: true, playback: { key: '', cue: 'ready', startedAtMs: 0 }, actionKey: '', actionCue: 'ready', peeking: false, winner: false, passedOut: false, drunkLevel: 0, wagerIntensity: 0.3 }
  const scene = {
    camera,
    seats: new Map([['me', seat]]),
    wagers: new Map([['me', wager]]),
    firstPersonDrink: { root: { visible: false } },
    pranks: { firstPerson: { root: { visible: false } }, flicks: new Map() },
    pot,
    dealer: null,
    firstPersonHands: hands,
  } as unknown as HeroHandsSceneLike
  const frame: HeroHandsFrame = {
    time: 3, delta: 0, width: WIDTH, height: HEIGHT, reducedMotion: false,
    hero: { id: 'me', stack: 900, bet: 0, avatarProfile: { skinColor: '#c58c66', sleeveColor: '#334455', realisticPerson: person } },
    firstPerson: true, turn: false, cards: [{ rank: 'A', suit: 's' }, { rank: 'K', suit: 'h' }] as unknown as HeroHandsFrame['cards'], host: null,
  }
  const out = new THREE.Vector3()
  const rig: HeroRig = {
    hands, camera, scene, wager, seat, frame, time: 3,
    step(dt, force) {
      rig.time += dt
      frame.time = rig.time
      frame.delta = dt
      hands.debugForce = force === null ? null : force === undefined ? { cue: 'ready' as ThreeActionCue, elapsedMs: 1e9 } : { cue: 'ready' as ThreeActionCue, elapsedMs: 1e9, ...force }
      updateHeroHands(scene, frame)
      camera.updateMatrixWorld(true)
    },
    world(side, site) {
      if (!getHeroHandSite(hands, side, site, out)) throw new Error(`no ${site}`)
      return out.clone()
    },
    site(side, site) {
      return rig.world(side, site).project(camera)
    },
  }
  for (let index = 0; index < 30; index += 1) rig.step(1 / 60)
  return rig
}
