/**
 * README: landing-d back room environment (work in progress).
 *
 * API
 *   createBackRoom(opts?: BackRoomOptions): BackRoom
 *     opts.shell    walls, ceiling, beams, trim, floor, riser (default true)
 *     opts.couch    leather sofa on the riser (default true)
 *     opts.chairs   true | seat numbers from TABLE_SEAT_POSITIONS (default seats 1..7), false for none
 *     opts.stools   two bar stools (default true)
 *     opts.ceilingY ceiling height (default 7.6, the game's basement)
 *     opts.textureSize wood texture size, 512 or 1024 (default 1024)
 *   returns { group, chairs (named sub-group 'landing-env-chairs' or null), lights: [], dispose() }
 *
 * Room (world units, the game's: table at origin, felt top y 0.4, about 2.3 units per metre)
 *   floor y -2, ceiling y 7.6, back wall face z -9.45, side walls x +-12.38, side walls run to z 11.
 *   Riser (lounge platform) x -2.2..12.38, z -9.45..-6.85, top y -1.15. Couch centre (2.85, -8.25).
 *   Kept clear on the back wall: TV rect centre (-2.4, 4.75) 4.0 x 2.5, neon slot centre (2.85, 4.9) 4.8 x 2.2.
 *   Beams run along z at x -10, -5, 0, 5, 10; girders along x at z -9.09, -4.4, 2.6.
 *
 * Not done yet (out of time): posters and pennants (atlas painter exists in textures.ts),
 * back bar and bottles, sconces and glow cards, haze. Draw calls today: about 6.
 */
import * as THREE from 'three'
import { TABLE_SEAT_POSITIONS } from '@/components/three/tableWagerLayout'
import { createKit } from './kit'
import { DEFAULT_CHAIR_SEATS, RESERVED, RISER, ROOM } from './roomLayout'
import { buildShell } from './shell'
import { buildChairGeometry, buildCouch, buildStools } from './furniture'
import { createLeatherNormal, createPlankWood } from './textures'
import { addMesh, merge, Tracker } from './util'

export { ROOM, RESERVED, RISER }

export interface BackRoomOptions {
  shell?: boolean
  couch?: boolean
  chairs?: boolean | readonly number[]
  stools?: boolean
  ceilingY?: number
  textureSize?: 512 | 1024
  anisotropy?: number
}

export interface BackRoom {
  group: THREE.Group
  chairs: THREE.Group | null
  lights: THREE.Light[]
  dispose(): void
}

export function createBackRoom(opts: BackRoomOptions = {}): BackRoom {
  const tracker = new Tracker()
  const group = new THREE.Group()
  group.name = 'landing-env'
  const ceilingY = opts.ceilingY ?? ROOM.ceilingY
  const size = opts.textureSize ?? 1024
  const aniso = opts.anisotropy ?? 8
  const kit = createKit()

  if (opts.shell !== false) buildShell(kit, ceilingY)
  if (opts.couch !== false) buildCouch(kit)
  if (opts.stools !== false) buildStools(kit)

  const wood = createPlankWood(size, aniso, tracker)
  const leatherNormal = createLeatherNormal(512, aniso, tracker)

  const shellMat = tracker.add(new THREE.MeshStandardMaterial({ ...wood, vertexColors: true, envMapIntensity: 0.6 }))
  const floorMat = tracker.add(new THREE.MeshStandardMaterial({ ...wood, vertexColors: true, roughness: 0.7, envMapIntensity: 0.8 }))
  const woodMat = tracker.add(new THREE.MeshStandardMaterial({ ...wood, vertexColors: true, roughness: 0.9, envMapIntensity: 0.6 }))
  const leatherMat = tracker.add(new THREE.MeshPhysicalMaterial({
    vertexColors: true, normalMap: leatherNormal, roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.45,
    sheen: 0.3, sheenRoughness: 0.5, sheenColor: new THREE.Color('#a06a50'), envMapIntensity: 0.9,
  }))
  const metalMat = tracker.add(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 1, roughness: 0.35 }))

  addMesh(group, merge(kit.shell), shellMat, 'landing-env-shell', tracker, { receive: true })
  addMesh(group, merge(kit.floor), floorMat, 'landing-env-floor', tracker, { receive: true })
  addMesh(group, merge(kit.wood), woodMat, 'landing-env-wood', tracker, { receive: true })
  addMesh(group, merge(kit.leather), leatherMat, 'landing-env-leather', tracker, { receive: true })
  addMesh(group, merge(kit.metal, ['position', 'normal', 'color']), metalMat, 'landing-env-metal', tracker)

  let chairs: THREE.Group | null = null
  const seats = opts.chairs === false ? [] : Array.isArray(opts.chairs) ? opts.chairs : DEFAULT_CHAIR_SEATS
  if (seats.length > 0) {
    chairs = new THREE.Group()
    chairs.name = 'landing-env-chairs'
    const geometry = buildChairGeometry()
    tracker.add(geometry.leather)
    tracker.add(geometry.wood)
    const hide = new THREE.InstancedMesh(geometry.leather, leatherMat, seats.length)
    const frame = new THREE.InstancedMesh(geometry.wood, woodMat, seats.length)
    const tones = ['#6a3a20', '#5a2418', '#4e2c1a', '#73411f']
    const matrix = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    seats.forEach((seat, index) => {
      const p = TABLE_SEAT_POSITIONS[seat as keyof typeof TABLE_SEAT_POSITIONS] ?? [0, 0, -4]
      const yaw = Math.atan2(p[0], p[2]) + Math.sin(seat * 2.3) * 0.1
      const out = 0.2 / Math.max(0.001, Math.hypot(p[0], p[2]))
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
      matrix.compose(new THREE.Vector3(p[0] * (1 + out), ROOM.floorY, p[2] * (1 + out)), q, new THREE.Vector3(1, 1, 1))
      hide.setMatrixAt(index, matrix)
      frame.setMatrixAt(index, matrix)
      hide.setColorAt(index, new THREE.Color(tones[index % tones.length]))
    })
    for (const mesh of [hide, frame]) {
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.computeBoundingSphere()
      chairs.add(mesh)
    }
    hide.name = 'landing-env-chair-leather'
    frame.name = 'landing-env-chair-wood'
    group.add(chairs)
    tracker.add({ dispose: () => { hide.dispose(); frame.dispose() } })
  }

  return {
    group,
    chairs,
    lights: [],
    dispose() {
      group.removeFromParent()
      tracker.dispose()
    },
  }
}
