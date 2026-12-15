import * as THREE from 'three'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { TABLE_FELT_SEMI_AXIS_X, TABLE_FELT_SEMI_AXIS_Z } from './tableWagerLayout'

/**
 * The table under its top: a plain wooden apron band beneath the padded rail,
 * a dark underside board and a trestle base (two sled feet, four posts, a
 * through stretcher). A home-game table on legs, with air under it.
 *
 * The real model is made in Blender (scripts/blender/build_poker_table.py ->
 * public/models/room/poker-table.glb, with baked ambient occlusion). What this
 * file builds straight away is a plain stand-in with the same outline, so the
 * room can draw before the model arrives and still looks right if it never
 * does. When the model lands, only geometry and two textures are swapped on the
 * same meshes and materials: no new shader, no new draw call.
 *
 * Nothing here touches the felt plane, the rail top or its inner edge: hands,
 * chips, cards and the walk paths all line up exactly as before.
 */

/** Floor height in table space (the chairs' feet stand here). */
export const TABLE_FLOOR_Y = -2.0
/** Underside board, below the felt. */
export const TABLE_UNDERSIDE_DROP = 0.3
/** Bottom edge of the apron band, below the felt: the top reads about a hand deep. */
export const APRON_BOTTOM_DROP = 0.4
/** Trestle centres along the long axis (table-local X). */
export const TRESTLE_XS = [-3.05, 3.05] as const
/** Half length of each trestle's sled foot, across the table (Z). */
export const TRESTLE_FOOT_HALF_LENGTH = 1.5
/** Half size (X, Z) of the floor rectangle the baked table shadow covers. */
export const FLOOR_SHADOW_HALF_SIZE = [7.4, 5.8] as const

export const TABLE_MODEL_URL = '/models/room/poker-table.glb'
export const TABLE_AO_URL = '/models/room/poker-table-ao.jpg'
export const TABLE_FLOOR_SHADOW_URL = '/models/room/poker-table-floor.jpg'
/** Draco decoder (copied from three's examples/jsm/libs/draco/gltf). */
export const DRACO_DECODER_PATH = '/draco/'

export type Profile = ReadonlyArray<readonly [number, number]>

/**
 * Apron cross-section as (outward offset from the felt edge, height), listed
 * from under the cushion down the outer face and back up to the underside
 * board. The Blender model uses the same outline.
 */
export function getApronProfile(railWidth: number, feltY: number): Profile {
  const r = railWidth
  const bottom = feltY - APRON_BOTTOM_DROP
  const points: Array<readonly [number, number]> = [
    [r - 0.075, feltY - 0.05],
    // Cap band just under the cushion.
    [r - 0.004, feltY - 0.05],
    [r - 0.004, feltY - 0.1],
    [r - 0.02, feltY - 0.112],
  ]
  // Half-round bead standing out of the cove: it catches the light and draws the top line.
  for (let step = 0; step < 7; step += 1) {
    const angle = Math.PI / 2 - (step / 6) * Math.PI
    points.push([r - 0.016 + Math.cos(angle) * 0.013, feltY - 0.126 + Math.sin(angle) * 0.013])
  }
  points.push(
    [r - 0.024, feltY - 0.142],
    [r - 0.014, feltY - 0.152],
    // The plain face.
    [r - 0.014, bottom + 0.03]
  )
  for (let step = 1; step <= 4; step += 1) {
    const angle = (step / 4) * (Math.PI / 2)
    points.push([r - 0.014 - 0.03 * (1 - Math.cos(angle)), bottom + 0.03 - 0.03 * Math.sin(angle)])
  }
  points.push(
    [r - 0.13, bottom],
    [r - 0.14, bottom + 0.01],
    // Short return up to the underside board.
    [r - 0.14, feltY - TABLE_UNDERSIDE_DROP + 0.002]
  )
  return points
}

/** Boxes of the stand-in trestle base: [centre, size], table-local. */
export function getTrestleBoxes(feltY: number): Array<{ center: [number, number, number]; size: [number, number, number] }> {
  const underside = feltY - TABLE_UNDERSIDE_DROP
  const footTop = TABLE_FLOOR_Y + 0.36
  const cleatBottom = underside - 0.26
  const railY = TABLE_FLOOR_Y + 0.82
  const boxes: Array<{ center: [number, number, number]; size: [number, number, number] }> = []
  for (const x of TRESTLE_XS) {
    boxes.push({ center: [x, (TABLE_FLOOR_Y + 0.05 + footTop) / 2, 0], size: [0.46, footTop - TABLE_FLOOR_Y - 0.05, TRESTLE_FOOT_HALF_LENGTH * 2] })
    boxes.push({ center: [x, (cleatBottom + underside) / 2, 0], size: [0.4, underside - cleatBottom, 2.84] })
    for (const z of [-0.82, 0.82]) {
      boxes.push({ center: [x, (footTop + cleatBottom) / 2, z], size: [0.42, cleatBottom - footTop, 0.5] })
    }
    boxes.push({ center: [x, railY, 0], size: [0.26, 0.4, 1.16] })
  }
  boxes.push({ center: [0, railY, 0], size: [TRESTLE_XS[1] - TRESTLE_XS[0] + 0.7, 0.24, 0.16] })
  return boxes
}

type Sweep = (profile: Profile, options?: { uTile?: number; vTile?: number; closeProfile?: boolean; segments?: number }) => THREE.BufferGeometry

export interface TableBase {
  /** Apron and trestle base, one mesh in the table's wood material (themes recolour it). */
  apron: THREE.Mesh
  /** Underside board, metal fittings and the floor shadow. */
  parts: THREE.Object3D[]
}

let whitePixel: THREE.DataTexture | null = null
/**
 * A 1x1 white occlusion map on the second UV set. Materials carry it from the
 * start so the baked map can replace it later without a shader recompile.
 */
export function getPlaceholderOcclusionMap() {
  if (!whitePixel) {
    whitePixel = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
    whitePixel.channel = 1
    whitePixel.needsUpdate = true
  }
  return whitePixel
}

function createStandInShadowTexture() {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (!context) return null
  // White is shadow: the texture is used as the plane's alpha.
  const gradient = context.createRadialGradient(32, 32, 3, 32, 32, 32)
  gradient.addColorStop(0, 'rgb(150,150,150)')
  gradient.addColorStop(0.5, 'rgb(96,96,96)')
  gradient.addColorStop(1, 'rgb(0,0,0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(canvas)
}

/**
 * Builds the stand-in base and asks for the Blender model. `sweep` is the
 * felt-ellipse sweeper from tableArt (passed in so both stay one implementation).
 */
export function createTableBase(
  woodMaterial: THREE.MeshPhysicalMaterial,
  railWidth: number,
  feltY: number,
  sweep: Sweep
): TableBase {
  const parts: THREE.Object3D[] = []
  const underY = feltY - TABLE_UNDERSIDE_DROP

  const woodParts: THREE.BufferGeometry[] = [sweep(getApronProfile(railWidth, feltY), { uTile: 3.2, vTile: 1.6 })]
  for (const { center, size } of getTrestleBoxes(feltY)) {
    woodParts.push(new THREE.BoxGeometry(...size).translate(...center))
  }
  const woodGeometry = mergeGeometries(woodParts, false) ?? woodParts[0]!
  if (woodGeometry !== woodParts[0]) woodParts.forEach(part => part.dispose())
  const apron = new THREE.Mesh(woodGeometry, woodMaterial)
  apron.name = 'wood-apron'
  apron.receiveShadow = true

  // Underside board: near-black and matt. It is the one part of the base that
  // casts: its shadow keeps the lamp off the legs and the floor under the top.
  const underside = new THREE.Mesh(
    new THREE.CircleGeometry(1, 96).rotateX(Math.PI / 2).scale(TABLE_FELT_SEMI_AXIS_X + railWidth - 0.14, 1, TABLE_FELT_SEMI_AXIS_Z + railWidth - 0.14).translate(0, underY, 0),
    new THREE.MeshStandardMaterial({
      color: '#241a12',
      roughness: 0.92,
      metalness: 0,
      envMapIntensity: 0.25,
      aoMap: getPlaceholderOcclusionMap(),
    })
  )
  underside.name = 'table-underside'
  underside.castShadow = true
  parts.push(underside)

  // Floor pads under the sled feet (the model adds bolt heads to the same mesh).
  const pads: THREE.BufferGeometry[] = []
  for (const x of TRESTLE_XS) {
    for (const z of [-TRESTLE_FOOT_HALF_LENGTH + 0.22, TRESTLE_FOOT_HALF_LENGTH - 0.22]) {
      pads.push(new THREE.CylinderGeometry(0.09, 0.11, 0.06, 16).translate(x, TABLE_FLOOR_Y + 0.03, z))
    }
  }
  const padGeometry = mergeGeometries(pads, false) ?? pads[0]!
  if (padGeometry !== pads[0]) pads.forEach(part => part.dispose())
  const metal = new THREE.Mesh(
    padGeometry,
    new THREE.MeshStandardMaterial({
      color: '#3a3936',
      roughness: 0.5,
      metalness: 0.85,
      envMapIntensity: 0.6,
      aoMap: getPlaceholderOcclusionMap(),
    })
  )
  metal.name = 'table-metal'
  metal.receiveShadow = true
  parts.push(metal)

  // The shadow the table lays on the floor. Starts as a soft oval; the baked one
  // (posts and feet drawn in) replaces it with the model.
  const shadowTexture = createStandInShadowTexture()
  let pool: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null = null
  if (shadowTexture) {
    pool = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ color: '#000000', alphaMap: shadowTexture, transparent: true, depthWrite: false, toneMapped: false })
    )
    pool.name = 'table-floor-shadow'
    pool.rotation.x = -Math.PI / 2
    pool.scale.set(TABLE_FELT_SEMI_AXIS_X + 1.1, TABLE_FELT_SEMI_AXIS_Z + 1.1, 1)
    pool.position.y = TABLE_FLOOR_Y + 0.022
    pool.renderOrder = -1
    parts.push(pool)
  }

  void loadTableModel().then(model => {
    if (!model) return
    const swap = (mesh: THREE.Mesh, geometry: THREE.BufferGeometry) => {
      mesh.geometry.dispose()
      mesh.geometry = geometry
    }
    swap(apron, model.wood)
    swap(underside, model.underside)
    swap(metal, model.metal)
    woodMaterial.aoMap = model.occlusion
    underside.material.aoMap = model.occlusion
    metal.material.aoMap = model.occlusion
    if (pool) {
      pool.material.alphaMap?.dispose()
      pool.material.alphaMap = model.floorShadow
      pool.scale.set(FLOOR_SHADOW_HALF_SIZE[0], FLOOR_SHADOW_HALF_SIZE[1], 1)
      // The table group is static (its matrices are baked once): bake this one again.
      pool.updateMatrix()
      pool.updateWorldMatrix(true, false)
    }
  })

  return { apron, parts }
}

export interface TableModel {
  wood: THREE.BufferGeometry
  underside: THREE.BufferGeometry
  metal: THREE.BufferGeometry
  /** Baked ambient occlusion for all three meshes (second UV set). */
  occlusion: THREE.Texture
  /** The table's shadow on the floor, white where it is darkest. */
  floorShadow: THREE.Texture
}

let tableModel: Promise<TableModel | null> | null = null

function loadTexture(url: string) {
  return new Promise<THREE.Texture>((resolve, reject) => {
    new THREE.TextureLoader().load(url, resolve, undefined, () => reject(new Error(`Could not load ${url}`)))
  })
}

/** Loads the Blender table once per page; null if it cannot be had (the stand-in stays). */
export function loadTableModel(): Promise<TableModel | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return Promise.resolve(null)
  tableModel ??= (async () => {
    const draco = new DRACOLoader()
    draco.setDecoderPath(DRACO_DECODER_PATH)
    try {
      const loader = new GLTFLoader()
      loader.setDRACOLoader(draco)
      const [gltf, occlusion, floorShadow] = await Promise.all([
        loader.loadAsync(TABLE_MODEL_URL),
        loadTexture(TABLE_AO_URL),
        loadTexture(TABLE_FLOOR_SHADOW_URL),
      ])
      const find = (name: string) => {
        const mesh = gltf.scene.getObjectByName(name) as THREE.Mesh | undefined
        if (!mesh?.isMesh) throw new Error(`poker-table.glb has no mesh named ${name}`)
        return mesh.geometry
      }
      // glTF texture space: no vertical flip. The bake uses the second UV set.
      occlusion.flipY = false
      occlusion.channel = 1
      occlusion.colorSpace = THREE.NoColorSpace
      floorShadow.colorSpace = THREE.NoColorSpace
      return { wood: find('table-wood'), underside: find('table-underside'), metal: find('table-metal'), occlusion, floorShadow }
    } catch (error) {
      console.warn('The table model could not be loaded; keeping the stand-in base.', error)
      return null
    } finally {
      draco.dispose()
    }
  })()
  return tableModel
}
