import * as THREE from 'three'
import { TABLE_FELT_SEMI_AXIS_X, TABLE_FELT_SEMI_AXIS_Z } from './tableWagerLayout'

/**
 * The table under its top: a short apron that tucks back under the rail (so the
 * top overhangs and throws a shadow line), a dark underside, and two turned
 * pedestals on round feet joined by a low stretcher. It replaces the old deep
 * wooden skirt that ran nearly to the floor and read as a solid drum.
 *
 * Nothing here touches the felt plane, the rail top or its inner edge: hands,
 * chips, cards and the walk paths all line up exactly as before.
 */

/** Floor height in table space (the chairs' feet stand here). */
export const TABLE_FLOOR_Y = -2.0
/** Apron depth below the felt: cap band, short face, then the undercut. */
export const APRON_FACE_DROP = 0.2
export const APRON_UNDERSIDE_DROP = 0.46
/** Pedestal centres along the long axis (table-local X). */
export const PEDESTAL_XS = [-2.35, 2.35] as const

export type Profile = ReadonlyArray<readonly [number, number]>

/**
 * Apron cross-section as (outward offset from the felt edge, height), outer
 * face first. `railWidth` is the padded rail's outer offset, `feltY` the cloth.
 */
export function getApronProfile(railWidth: number, feltY: number): Profile {
  const r = railWidth
  return [
    [r - 0.07, feltY - 0.05],
    // Cap band just under the cushion.
    [r - 0.005, feltY - 0.05],
    [r - 0.005, feltY - 0.1],
    // Small cove, then the apron face.
    [r - 0.022, feltY - 0.115],
    [r - 0.02, feltY - 0.13],
    [r - 0.012, feltY - 0.14],
    [r - 0.012, feltY - APRON_FACE_DROP],
    // Lower lip, then the undercut sweeping back under the top.
    [r - 0.04, feltY - APRON_FACE_DROP - 0.03],
    [r - 0.16, feltY - 0.33],
    [r - 0.42, feltY - APRON_UNDERSIDE_DROP + 0.02],
    [r - 0.55, feltY - APRON_UNDERSIDE_DROP],
    [-0.4, feltY - APRON_UNDERSIDE_DROP],
  ]
}

/** Lathe profile of one pedestal, (radius, height) from the floor up to the underside. */
export function getPedestalProfile(feltY: number): THREE.Vector2[] {
  const top = feltY - APRON_UNDERSIDE_DROP
  const floor = TABLE_FLOOR_Y
  const h = top - floor
  const at = (fraction: number) => floor + fraction * h
  const points: Array<[number, number]> = [
    [0.0, floor + 0.001],
    [1.02, floor + 0.001],
    [1.06, floor + 0.04],
    [1.02, floor + 0.09],
    // Domed foot rising into the column.
    [0.86, at(0.08)],
    [0.6, at(0.15)],
    [0.42, at(0.21)],
    // Collar ring.
    [0.46, at(0.24)],
    [0.46, at(0.27)],
    [0.34, at(0.3)],
    // Swelling turned column, narrowest just under the cap.
    [0.38, at(0.45)],
    [0.36, at(0.62)],
    [0.28, at(0.78)],
    [0.26, at(0.84)],
    // Upper collar and the spreading cap plate.
    [0.34, at(0.87)],
    [0.34, at(0.9)],
    [0.52, at(0.95)],
    [0.8, at(0.985)],
    [0.82, top],
    [0.0, top],
  ]
  return points.map(([radius, y]) => new THREE.Vector2(radius, y))
}

/** Runs the wood grain up a lathe (grain follows U in the maps). */
function grainUp(geometry: THREE.BufferGeometry, around: number, up: number) {
  const uvs = geometry.getAttribute('uv')
  for (let index = 0; index < uvs.count; index += 1) uvs.setXY(index, uvs.getY(index) * up, uvs.getX(index) * around)
  return geometry
}

export interface TableBase {
  apron: THREE.Mesh
  parts: THREE.Object3D[]
}

/**
 * Builds the apron (sharing the wood material, so themes recolour it), the dark
 * underside and the pedestal base. `sweep` is the felt-ellipse sweeper from
 * tableArt (passed in so both stay one implementation).
 */
export function createTableBase(
  woodMaterial: THREE.MeshPhysicalMaterial,
  trimMaterial: THREE.Material,
  railWidth: number,
  feltY: number,
  sweep: (profile: Profile, options?: { uTile?: number; vTile?: number; closeProfile?: boolean; segments?: number }) => THREE.BufferGeometry
): TableBase {
  const parts: THREE.Object3D[] = []

  const apron = new THREE.Mesh(sweep(getApronProfile(railWidth, feltY), { uTile: 3.2, vTile: 1.6 }), woodMaterial)
  apron.name = 'wood-apron'
  apron.castShadow = true
  apron.receiveShadow = true

  // A slim metal bead in the cove: catches the key light and draws the apron's top line.
  const bead: Array<readonly [number, number]> = []
  for (let step = 0; step < 10; step += 1) {
    const angle = Math.PI - (step / 10) * Math.PI * 2
    bead.push([railWidth - 0.012 + Math.cos(angle) * 0.011, feltY - 0.122 + Math.sin(angle) * 0.011])
  }
  const railBead = new THREE.Mesh(sweep(bead, { closeProfile: true }), trimMaterial)
  railBead.name = 'brass-rail-bead'
  parts.push(railBead)

  // Underside: near-black, a touch of roughness so it never shines.
  const underside = new THREE.Mesh(
    new THREE.CircleGeometry(1, 64),
    new THREE.MeshStandardMaterial({ color: '#120b07', roughness: 0.95, metalness: 0, envMapIntensity: 0.1 })
  )
  underside.name = 'table-underside'
  underside.rotation.x = Math.PI / 2
  underside.scale.set(TABLE_FELT_SEMI_AXIS_X + 0.2, TABLE_FELT_SEMI_AXIS_Z + 0.2, 1)
  underside.position.y = feltY - APRON_UNDERSIDE_DROP - 0.002
  parts.push(underside)

  // Pedestals share the apron's wood material, so every theme recolours the whole table at once.
  const baseMaterial = woodMaterial
  const pedestalGeometry = grainUp(new THREE.LatheGeometry(getPedestalProfile(feltY), 40), 4, 1.2)
  for (const x of PEDESTAL_XS) {
    const pedestal = new THREE.Mesh(pedestalGeometry, baseMaterial)
    pedestal.name = 'table-pedestal'
    pedestal.position.x = x
    // Oval in plan: wider along the table, so the feet read under a long top.
    pedestal.scale.set(1.15, 1, 0.9)
    pedestal.receiveShadow = true
    parts.push(pedestal)
    // Metal band at the column's lower collar.
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.018, 8, 40), trimMaterial)
    band.name = 'table-pedestal-band'
    band.rotation.x = Math.PI / 2
    band.position.set(x, TABLE_FLOOR_Y + 0.255 * (feltY - APRON_UNDERSIDE_DROP - TABLE_FLOOR_Y), 0)
    band.scale.set(1.15, 0.9, 1)
    parts.push(band)
  }

  // Low stretcher joining the two columns: a rounded wooden beam.
  const span = PEDESTAL_XS[1] - PEDESTAL_XS[0]
  const stretcher = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, span, 6, 14), baseMaterial)
  stretcher.name = 'table-stretcher'
  stretcher.rotation.z = Math.PI / 2
  stretcher.scale.set(1, 1, 0.8)
  stretcher.position.set(0, TABLE_FLOOR_Y + 0.42, 0)
  stretcher.receiveShadow = true
  parts.push(stretcher)

  // Soft dark pool on the floor under the top: cheap ambient occlusion.
  const shadowCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null
  if (shadowCanvas) {
    shadowCanvas.width = 64
    shadowCanvas.height = 64
    const context = shadowCanvas.getContext('2d')
    if (context) {
      const gradient = context.createRadialGradient(32, 32, 4, 32, 32, 32)
      gradient.addColorStop(0, 'rgba(0,0,0,0.62)')
      gradient.addColorStop(0.62, 'rgba(0,0,0,0.42)')
      gradient.addColorStop(1, 'rgba(0,0,0,0)')
      context.fillStyle = gradient
      context.fillRect(0, 0, 64, 64)
      const texture = new THREE.CanvasTexture(shadowCanvas)
      texture.colorSpace = THREE.SRGBColorSpace
      const pool = new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false })
      )
      pool.name = 'table-floor-shadow'
      pool.rotation.x = -Math.PI / 2
      pool.scale.set(TABLE_FELT_SEMI_AXIS_X + 0.9, TABLE_FELT_SEMI_AXIS_Z + 0.9, 1)
      pool.position.y = TABLE_FLOOR_Y + 0.022
      pool.renderOrder = -1
      parts.push(pool)
    }
  }

  return { apron, parts }
}
