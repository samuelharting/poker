import * as THREE from 'three'
import { versionedAssetUrl } from '@/lib/assetVersion'
import { createGltfLoader, loadGltf } from './gltfLoader'
import { BOARD_CARD_DEPTH, BOARD_CARD_GAP, BOARD_CARD_WIDTH, BOARD_Z } from './tableArt'

/**
 * The baked basement for weak devices (tiers 2 and 3).
 *
 * The static room (shell, rug, wall props, the table's body, rail and felt) is
 * baked in Blender with Cycles (scripts/blender/build-baked-room.mjs): the lamp
 * pool, the dark corners, the neon and TV glow and the table's shadow live in
 * one lightmap. Here that room is drawn with MeshBasicMaterial (albedo x
 * lightmap, no light loop, no shadow lookups), one mesh per original material.
 *
 * The room decides once, at build time, from the tier it starts on
 * (wantsBakedRoom): those devices then create only the cheap light set for the
 * people, cards and chips (see createStageLights) and no shadow map. A tier
 * change mid-session does not switch it (that would recompile every program).
 *
 * The live meshes stay in the scene, hidden, so theme and chill code that finds
 * them by name keeps working. A baked mesh stands in only when every live mesh
 * it replaces is found with the vertex count it was baked from: a room that
 * changed since the bake keeps those parts realtime-lit instead of drawing
 * stale geometry. Baked meshes carry userData.static = true.
 */

export const BAKED_ROOM_MANIFEST_URL = '/models/room/baked-room.json'
/** Lowest render tier (0 = top) that starts on the baked room. */
export const BAKED_ROOM_MIN_TIER = 2
/** How long the room waits for the live meshes (theme props, the table model) before baking what it has. */
const MATCH_WAIT_MS = 30_000

export interface BakedRoomManifest {
  version: number
  glb: string
  lightmap: string
  intensity: number
  groups: Array<{
    name: string
    rep: string
    owner: string | null
    /** Multiplier on `intensity` for this material (fitted against the realtime room). */
    gain?: number
    /** Felt only: flat light added under the lightmap (the realtime felt's sheen and ambient). */
    lift?: number
    /** Matches the group to the realtime room, 7 RGB coefficients (see BAKED_FIT_BASIS); scripts/calibrate-baked-room.mjs writes it. */
    fit?: number[]
    members: Array<{ key: string; verts: number; index: number }>
  }>
  hide: Array<{ key: string; verts: number }>
}

/** Dev switch: window.__pokerBakedRoom = false keeps the realtime room on every tier, true forces the baked one. */
function devOverride(): boolean | null {
  if (process.env.NODE_ENV === 'production') return null
  const value = (globalThis as { __pokerBakedRoom?: boolean }).__pokerBakedRoom
  return typeof value === 'boolean' ? value : null
}

/** Whether a room starting on `startLevel` (RenderQuality, 0 = top) uses the baked room. */
export function wantsBakedRoom(startLevel: number): boolean {
  const forced = devOverride()
  if (forced !== null) return forced
  return startLevel >= BAKED_ROOM_MIN_TIER
}

/** The scene path the bake keyed each mesh by (scripts/blender/dump-static-room.mjs uses the same). */
export function sceneKey(object: THREE.Object3D, scene: THREE.Object3D): string {
  const parts: string[] = []
  for (let node: THREE.Object3D | null = object; node && node !== scene; node = node.parent) {
    const parent: THREE.Object3D | null = node.parent
    if (parent === scene && node.name) {
      // Named top-level objects (stable while others come and go); a repeated name gets its ordinal.
      let ordinal = 0
      for (const sibling of scene.children) {
        if (sibling === node) break
        if (sibling.name === node.name) ordinal += 1
      }
      parts.push(ordinal ? `${node.name}#${ordinal}` : node.name)
    } else parts.push(`${node.name || '_'}.${parent ? parent.children.indexOf(node) : 0}`)
  }
  return parts.reverse().join('/')
}

function vertexCount(mesh: THREE.Mesh) {
  return mesh.geometry?.attributes?.position?.count ?? -1
}

function indexCount(mesh: THREE.Mesh) {
  return mesh.geometry?.index?.count ?? 0
}

/**
 * The felt's print, cut down for the baked room: the board slot guides, the tuck
 * under the cushion and the darker cloth toward the rail (tableArt.ts prints the
 * same in its lit shader), plus its knee on the brightest lamp light.
 */
function printBakedFelt(material: THREE.MeshBasicMaterial, lift: number) {
  const pitch = (BOARD_CARD_WIDTH + BOARD_CARD_GAP).toFixed(4)
  const half = `vec2(${(BOARD_CARD_WIDTH * 0.52 + 0.006).toFixed(4)}, ${(BOARD_CARD_DEPTH * 0.52 + 0.006).toFixed(4)})`
  material.onBeforeCompile = shader => {
    shader.vertexShader = `varying vec2 vFeltPos;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n  vFeltPos = position.xz;'
    )
    shader.fragmentShader = `varying vec2 vFeltPos;\n${shader.fragmentShader}`
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
      #ifdef USE_MAP
      {
        float slotIndex = clamp(floor(vFeltPos.x / ${pitch} + 0.5), -2.0, 2.0);
        vec2 slotP = abs(vec2(vFeltPos.x - slotIndex * ${pitch}, vFeltPos.y - ${BOARD_Z.toFixed(4)}));
        vec2 slotK = slotP - ${half} + 0.05;
        float slotD = abs(length(max(slotK, 0.0)) + min(max(slotK.x, slotK.y), 0.0) - 0.05);
        float slotAa = max(fwidth(slotD), 1e-4);
        float slotLine = 1.0 - smoothstep(0.0055 - slotAa, 0.0055 + slotAa, slotD);
        float slotHalo = (1.0 - smoothstep(0.0, 0.03, slotD)) * 0.18;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.37, 0.22), 0.5 * (slotLine * 0.75 + slotHalo * (1.0 - slotLine)));
        float feltEdge = length((vMapUv - 0.5) * 2.0);
        float feltTuck = smoothstep(0.9, 1.0, feltEdge);
        diffuseColor.rgb *= 1.0 - 0.5 * feltTuck * feltTuck;
        diffuseColor.rgb *= 1.0 - 0.3 * smoothstep(0.35, 0.97, feltEdge);
      }
      #endif`
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
        outgoingLight += diffuseColor.rgb * ${lift.toFixed(3)};
        float feltLuma = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
        const float feltKnee = 0.27;
        float over = max(feltLuma - feltKnee, 0.0);
        float compressed = min(feltLuma, feltKnee) + over / (1.0 + over * 3.2);
        vec3 squeezed = outgoingLight * (compressed / max(feltLuma, 1e-4));
        outgoingLight = mix(squeezed, diffuseColor.rgb * compressed * 1.9, 0.5 * smoothstep(0.0, 0.25, over));
      }
      #include <opaque_fragment>`
      )
  }
  material.customProgramCacheKey = () => `baked-felt-v1-${lift.toFixed(3)}`
}

/**
 * The Cycles bake is close to the realtime room, not equal to it: warmer wood, a
 * flat rail without its lamp sheen, a darker left side. Each group therefore
 * carries a smooth correction, log(realtime / baked) as a low polynomial over the
 * room, fitted from the seated camera (which never moves, so even the soft
 * highlight on the leather can be part of it). One exp per pixel, one program.
 */
export const BAKED_FIT_BASIS = 'fit[0] + fit[1] * p.x + fit[2] * p.z + fit[3] * p.x * p.x + fit[4] * p.z * p.z + fit[5] * p.y + fit[6] * p.x * p.x * p.x * p.x'
const FIT_SCALE = 'vec3(6.0, 4.0, 6.0)'

function fitBaked(material: THREE.MeshBasicMaterial, coefficients: number[] | undefined) {
  const off = process.env.NODE_ENV !== 'production' && (globalThis as { __pokerBakedFit?: boolean }).__pokerBakedFit === false
  const values = !off && coefficients?.length === 21 ? coefficients : new Array<number>(21).fill(0)
  const uniform = { value: Array.from({ length: 7 }, (_, index) => new THREE.Vector3().fromArray(values, index * 3)) }
  const before = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer)
    shader.uniforms.fit = uniform
    shader.vertexShader = `varying vec3 vBakedAt;\n${shader.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vBakedAt = position;')
    shader.fragmentShader = `varying vec3 vBakedAt;\nuniform vec3 fit[7];\n${shader.fragmentShader}`.replace(
      '#include <opaque_fragment>',
      `{
        vec3 p = vBakedAt / ${FIT_SCALE};
        p.x = clamp(p.x, -1.35, 1.35);
        outgoingLight *= exp(clamp(${BAKED_FIT_BASIS}, -1.6, 1.6));
      }
      #include <opaque_fragment>`
    )
  }
  material.customProgramCacheKey = () => `${key}|baked-fit-v2`
}

/** Smooth normals from the positions alone (the asset carries none): corners in the same place share one, so UV seams never show. */
function addSmoothNormals(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute('position')
  const index = geometry.index
  if (!index || geometry.getAttribute('normal')) return
  const sums = new Map<string, THREE.Vector3>()
  const keys = Array.from({ length: position.count }, (_, at) => `${Math.round(position.getX(at) * 500)},${Math.round(position.getY(at) * 500)},${Math.round(position.getZ(at) * 500)}`)
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  for (let at = 0; at < index.count; at += 3) {
    const corners = [index.getX(at), index.getX(at + 1), index.getX(at + 2)]
    a.fromBufferAttribute(position, corners[0]!)
    b.fromBufferAttribute(position, corners[1]!).sub(a)
    c.fromBufferAttribute(position, corners[2]!).sub(a)
    b.cross(c)
    for (const corner of corners) {
      const sum = sums.get(keys[corner]!)
      if (sum) sum.add(b)
      else sums.set(keys[corner]!, b.clone())
    }
  }
  const normals = new Float32Array(position.count * 3)
  keys.forEach((key, at) => sums.get(key)?.normalize().toArray(normals, at * 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
}

/**
 * Lamp sheen on the leather rail: the one highlight the eye misses in a baked
 * room. Two fixed lamps (over the table, and the fill behind the player), broken
 * up by the leather's own print so it reads as grain, not plastic.
 */
function polishBakedLeather(material: THREE.MeshBasicMaterial) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = `varying vec3 vRailAt;\nvarying vec3 vRailNormal;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n  vRailAt = position;\n  vRailNormal = normal;'
    )
    shader.fragmentShader = `varying vec3 vRailAt;
varying vec3 vRailNormal;
float railSheen(vec3 lamp, vec3 n, vec3 v, float tightness) {
  vec3 l = lamp - vRailAt;
  float nl = max(dot(n, normalize(l)), 0.0);
  return nl * pow(max(dot(n, normalize(normalize(l) + v)), 0.0), tightness);
}
${shader.fragmentShader}`.replace(
      '#include <opaque_fragment>',
      `{
        float grain = dot(diffuseColor.rgb, vec3(0.3, 0.5, 0.2));
        vec3 n = normalize(vRailNormal + 7.0 * (dFdx(grain) * normalize(dFdx(vRailAt)) + dFdy(grain) * normalize(dFdy(vRailAt))));
        vec3 v = normalize(cameraPosition - vRailAt);
        outgoingLight += vec3(1.0, 0.8, 0.58) * (0.09 * railSheen(vec3(0.0, 3.4, 6.2), n, v, 22.0) + 0.12 * railSheen(vec3(0.6, 11.0, 2.4), n, v, 34.0));
      }
      #include <opaque_fragment>`
    )
  }
  material.customProgramCacheKey = () => 'baked-leather-v1'
}

interface Loaded {
  manifest: BakedRoomManifest
  meshes: Map<string, THREE.BufferGeometry>
  lightmap: THREE.Texture
}

let loading: Promise<Loaded | null> | null = null

function loadTexture(url: string) {
  return new Promise<THREE.Texture>((resolve, reject) => {
    new THREE.TextureLoader().load(url, resolve, undefined, () => reject(new Error(`Could not load ${url}`)))
  })
}

/** Fetches the baked room once per page (null if any part cannot be had). Starts early: call it at build time. */
export function loadBakedRoom(): Promise<Loaded | null> {
  if (typeof window === 'undefined') return Promise.resolve(null)
  loading ??= (async () => {
    try {
      const response = await fetch(versionedAssetUrl(BAKED_ROOM_MANIFEST_URL))
      if (!response.ok) throw new Error(`${BAKED_ROOM_MANIFEST_URL}: ${response.status}`)
      const manifest = (await response.json()) as BakedRoomManifest
      const base = BAKED_ROOM_MANIFEST_URL.slice(0, BAKED_ROOM_MANIFEST_URL.lastIndexOf('/') + 1)
      const [gltf, lightmap] = await Promise.all([
        loadGltf(createGltfLoader(), versionedAssetUrl(base + manifest.glb)),
        loadTexture(versionedAssetUrl(base + manifest.lightmap)),
      ])
      // Lightmap UVs are the second set; the image is stored like Blender's (v up), so the default flipY.
      lightmap.channel = 1
      lightmap.colorSpace = THREE.SRGBColorSpace
      lightmap.generateMipmaps = true
      lightmap.minFilter = THREE.LinearMipmapLinearFilter
      const meshes = new Map<string, THREE.BufferGeometry>()
      gltf.scene.updateMatrixWorld(true)
      gltf.scene.traverse(object => {
        const mesh = object as THREE.Mesh
        if (!mesh.isMesh) return
        // Positions are quantized under a node transform: fold it in (the baked meshes sit at the origin).
        const geometry = new THREE.BufferGeometry()
        for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) {
          if (name === 'normal') continue
          const source = attribute as THREE.BufferAttribute
          const values = new Float32Array(source.count * source.itemSize)
          for (let index = 0; index < source.count; index += 1) {
            for (let component = 0; component < source.itemSize; component += 1) values[index * source.itemSize + component] = source.getComponent(index, component)
          }
          geometry.setAttribute(name, new THREE.BufferAttribute(values, source.itemSize))
        }
        geometry.setIndex(mesh.geometry.index)
        geometry.applyMatrix4(mesh.matrixWorld)
        meshes.set(mesh.name, geometry)
      })
      return { manifest, meshes, lightmap }
    } catch (error) {
      console.warn('The baked room could not be loaded; the room stays realtime-lit.', error)
      return null
    }
  })()
  return loading
}

export interface BakedRoomLinks {
  readonly deferred: boolean
  start: (root: THREE.Object3D) => void
  whenLinked: (reveal: () => void, maxWaitMs?: number) => void
}

export interface BakedRoom {
  /** The baked meshes (hidden until their programs are linked). */
  group: THREE.Group
  /** Baked groups in use, once applied (0 before). */
  readonly applied: number
  /** 'waiting' for the asset or the live room, 'linking' its programs, 'live', or 'off' (nothing usable). */
  readonly state: 'waiting' | 'linking' | 'live' | 'off'
  /** Per frame: applies the bake once the live room is there, then keeps the live stand-ins hidden. */
  update: (now: number) => void
  dispose: () => void
}

interface Active {
  mesh: THREE.Mesh
  members: THREE.Mesh[]
  /** The live mesh whose parents decide whether the baked one shows (theme decor, chill names). */
  rep: THREE.Mesh
}

/**
 * Starts the baked room for `scene`. The meshes are built when the asset and
 * the live room are both there, compiled in the background (links) and only
 * then swapped in, so the swap costs no frame.
 */
export function createBakedRoom(scene: THREE.Scene, links: BakedRoomLinks): BakedRoom {
  const group = new THREE.Group()
  group.name = 'baked-room'
  group.matrixAutoUpdate = false
  group.visible = false
  scene.add(group)
  let loaded: Loaded | null | undefined
  let disposed = false
  let startedAt = -1
  let state: 'waiting' | 'linking' | 'live' | 'off' = 'waiting'
  const active: Active[] = []
  const hidden: THREE.Mesh[] = []
  const materials: THREE.Material[] = []
  let nextTry = 0

  loadBakedRoom().then(result => {
    if (disposed) return
    loaded = result
    if (!result) state = 'off'
  })

  const tryApply = (now: number) => {
    // A scene walk: at most twice a second while the room is still being built.
    if (!loaded || now < nextTry) return
    nextTry = now + 500
    if (startedAt < 0) startedAt = now
    const byKey = new Map<string, THREE.Mesh>()
    scene.traverse(object => {
      const mesh = object as THREE.Mesh
      if (mesh.isMesh && object.parent !== group) byKey.set(sceneKey(object, scene), mesh)
    })
    const ready: Array<{ name: string; rep: THREE.Mesh; members: THREE.Mesh[]; gain: number; lift: number; fit?: number[] }> = []
    let missing = 0
    for (const entry of loaded.manifest.groups) {
      const members: THREE.Mesh[] = []
      for (const member of entry.members) {
        const mesh = byKey.get(member.key)
        if (mesh && vertexCount(mesh) === member.verts && indexCount(mesh) === member.index) members.push(mesh)
      }
      const rep = byKey.get(entry.rep)
      if (members.length === entry.members.length && rep && loaded.meshes.has(entry.name)) ready.push({ name: entry.name, rep, members, gain: entry.gain ?? 1, lift: entry.lift ?? 0, fit: entry.fit })
      else missing += 1
    }
    // Wait for the theme props and the table model, up to a point; then take what matches.
    if (missing > 0 && now - startedAt < MATCH_WAIT_MS) return
    if (process.env.NODE_ENV !== 'production' && missing > 0) {
      const have = new Set(ready.map(entry => entry.name))
      const absent = loaded.manifest.groups.filter(entry => !have.has(entry.name)).map(entry => {
        const bad = entry.members.find(member => {
          const mesh = byKey.get(member.key)
          return !mesh || vertexCount(mesh) !== member.verts || indexCount(mesh) !== member.index
        })
        const mesh = bad ? byKey.get(bad.key) : null
        return `${entry.rep} (${bad?.key}: ${mesh ? `${vertexCount(mesh)}/${indexCount(mesh)} vs ${bad?.verts}/${bad?.index}` : 'not found'})`
      })
      console.info(`[baked room] ${absent.length} groups stay realtime: ${absent.join('; ')}`)
    }
    if (ready.length === 0) {
      state = 'off'
      return
    }
    for (const entry of ready) {
      const source = entry.rep.material as THREE.MeshStandardMaterial
      const material = new THREE.MeshBasicMaterial({
        map: source.map ?? null,
        color: source.color?.clone() ?? new THREE.Color(1, 1, 1),
        vertexColors: Boolean(source.vertexColors),
        lightMap: loaded.lightmap,
        lightMapIntensity: loaded.manifest.intensity * entry.gain,
        side: source.side,
      })
      material.name = `baked:${entry.name}`
      if (entry.rep.name === 'printed-felt') printBakedFelt(material, entry.lift)
      if (entry.rep.name === 'padded-leather-rail') {
        addSmoothNormals(loaded.meshes.get(entry.name)!)
        polishBakedLeather(material)
      }
      fitBaked(material, entry.fit)
      materials.push(material)
      const mesh = new THREE.Mesh(loaded.meshes.get(entry.name)!, material)
      mesh.name = entry.name
      mesh.matrixAutoUpdate = false
      mesh.userData.static = true
      group.add(mesh)
      active.push({ mesh, members: entry.members, rep: entry.rep })
    }
    for (const entry of loaded.manifest.hide) {
      const mesh = byKey.get(entry.key)
      if (mesh && vertexCount(mesh) === entry.verts) hidden.push(mesh)
    }
    group.updateMatrixWorld(true)
    state = 'linking'
    // Link the few new programs in the background, then swap in one frame.
    group.visible = true
    links.start(group)
    group.visible = false
    links.whenLinked(() => {
      if (disposed) return
      state = 'live'
      group.visible = true
      syncVisibility()
    })
  }

  const ownerVisible = (rep: THREE.Mesh) => {
    for (let node = rep.parent; node && node !== scene; node = node.parent) if (!node.visible) return false
    return true
  }

  const syncVisibility = () => {
    for (const entry of active) {
      entry.mesh.visible = ownerVisible(entry.rep)
      for (const member of entry.members) member.visible = false
    }
    for (const mesh of hidden) mesh.visible = false
  }

  return {
    group,
    get applied() {
      return state === 'live' ? active.length : 0
    },
    get state() {
      return state
    },
    update(now) {
      if (state === 'waiting') tryApply(now)
      else if (state === 'live') syncVisibility()
    },
    dispose() {
      disposed = true
      group.removeFromParent()
      for (const material of materials) material.dispose()
      // Geometries and the lightmap are shared by every room this page builds (StrictMode, remounts).
    },
  }
}
