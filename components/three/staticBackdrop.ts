import * as THREE from 'three'

/**
 * Static backdrop cache: draw the parts of the room that do not change once
 * into a render target (colour + depth), then each frame lay that down as the
 * first opaque draw and render only the moving things on top of it.
 *
 * How it stays generic (the room's geometry may be rebuilt, merged or baked
 * by other work):
 * - Opt in by tagging a root: `object.userData.staticBackdrop = true`. Every
 *   mesh under it is a candidate; `userData.staticBackdrop = false` on any
 *   object keeps it (and what is under it) live.
 * - A candidate is only cached when caching cannot change the picture: an
 *   opaque, depth-writing, plain (not skinned / instanced / morphed) leaf mesh
 *   with no per-draw hook, that casts no shadow and does not receive one where
 *   a shadow-casting light can reach it (the key light's shadows of players,
 *   chips and cards must stay live on the felt and the floor).
 * - Anything a candidate does that the cache cannot follow (its matrix, its
 *   material scalars or textures changing frame to frame) demotes it to live.
 *
 * When the cache is used (exact-match rule): the camera's world matrix and
 * projection must be bit-identical to the captured ones, and so must the
 * target size, every light that lights the room (position within a small
 * tolerance, for the bulb's few-millimetre sway), the scene's environment and
 * fog, and every cached mesh's state. Any other frame draws the full scene as
 * before. A new capture is taken only once the signature has held for one
 * frame, so a moving camera never pays for captures it cannot reuse.
 *
 * The composite: a full-screen quad in the scene (renderOrder far below
 * everything) writes the cached colour and, through gl_FragDepth, the cached
 * depth. Opaque results do not depend on draw order under a depth test, and
 * only opaque meshes are cached, so transparent things still blend over the
 * same pixels as before. Shadow maps are never re-rendered by a capture.
 *
 * Switch: `window.__staticBackdrop = false` turns it off at once (any build);
 * `true` turns it on wherever it can run (tiers 1-3, through the composer).
 * Otherwise STATIC_BACKDROP_TIERS decides (empty today, see there).
 */

/** Layer the capture camera sees: cached meshes and every light. */
export const STATIC_BACKDROP_LAYER = 30

const TEXTURE_KEYS = ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'lightMap', 'alphaMap', 'bumpMap', 'envMap', 'specularMap', 'displacementMap'] as const
/** Light positions may drift this far (world units) before the cache is re-taken. */
const LIGHT_POSITION_TOLERANCE = 0.03
/** A cached mesh whose own state changes this many frames in a row is treated as live from then on. */
const DEMOTE_AFTER_CHANGES = 3
/** Frames between re-scans of the tagged roots (also re-scanned on invalidate and when the scene's top level changes). */
const RESCAN_FRAMES = 90
/** Extra radius (world units) around a receiver when testing it against a shadow frustum. */
const SHADOW_FRUSTUM_MARGIN = 0.35
const defaultOnBeforeRender = THREE.Object3D.prototype.onBeforeRender

export interface StaticBackdropStats {
  hits: number
  captures: number
  misses: number
  cached: number
  demoted: number
  active: boolean
  /** Names of the meshes demoted to live (debugging; capped). */
  demotedNames: string[]
}

interface CachedMesh {
  mesh: THREE.Mesh
  prev: number[]
  cur: number[]
  /** Frames in a row its state has changed (a one-off change, like a chalkboard redraw, never demotes it). */
  changes: number
}

type BackdropWindow = { __staticBackdrop?: boolean }

/** The kill switch: false off, true forced on, undefined leaves it to the tier gate. */
export function readStaticBackdropFlag(): boolean | undefined {
  if (typeof window === 'undefined') return undefined
  const flag = (window as unknown as BackdropWindow).__staticBackdrop
  return typeof flag === 'boolean' ? flag : undefined
}

/**
 * Tiers it runs on by default. Empty for now: measured 2026-12-18 at 4x CPU it
 * bought no frame rate (the seated camera's breathing sway and glances move it
 * every frame, so the cache never matches in play; with a pinned camera it hit
 * about 60% of frames but the static room is only ~10 draws of ~150, and those
 * frames are script-bound). Put 2 and 3 here to switch it on for low tiers.
 */
export const STATIC_BACKDROP_TIERS: readonly number[] = []

/** Tier gate (tiers 1-3 can run it: scene pass without MSAA or the contact-shadow pass; the room never asks at tier 0). */
export function staticBackdropWanted(quality: number, flag: boolean | undefined = readStaticBackdropFlag()) {
  if (flag !== undefined) return flag
  return STATIC_BACKDROP_TIERS.includes(quality)
}

function pushColor(out: number[], color: THREE.Color | undefined) {
  if (color) out.push(color.r, color.g, color.b)
  else out.push(-1, -1, -1)
}

function pushUniformValue(out: number[], value: unknown) {
  if (typeof value === 'number') out.push(value)
  else if (typeof value === 'boolean') out.push(value ? 1 : 0)
  else if (value instanceof THREE.Color) out.push(value.r, value.g, value.b)
  else if (value instanceof THREE.Vector2) out.push(value.x, value.y)
  else if (value instanceof THREE.Vector3) out.push(value.x, value.y, value.z)
  else if (value instanceof THREE.Vector4) out.push(value.x, value.y, value.z, value.w)
  else if (value instanceof THREE.Texture) out.push(value.id, value.version)
}

function pushMaterial(out: number[], material: THREE.Material) {
  const m = material as THREE.Material & Record<string, unknown>
  out.push((material as unknown as { id: number }).id, material.version, material.visible ? 1 : 0, material.opacity, material.side)
  pushColor(out, m.color as THREE.Color | undefined)
  pushColor(out, m.emissive as THREE.Color | undefined)
  out.push(
    typeof m.emissiveIntensity === 'number' ? m.emissiveIntensity : -1,
    typeof m.roughness === 'number' ? m.roughness : -1,
    typeof m.metalness === 'number' ? m.metalness : -1,
    typeof m.envMapIntensity === 'number' ? m.envMapIntensity : -1,
  )
  for (const key of TEXTURE_KEYS) {
    const texture = m[key] as THREE.Texture | null | undefined
    if (texture && (texture as THREE.Texture).isTexture) out.push(texture.id, texture.version)
  }
  const uniforms = (m as { uniforms?: Record<string, { value: unknown }> }).uniforms
  if (uniforms) for (const name in uniforms) pushUniformValue(out, uniforms[name]?.value)
  // onBeforeCompile shaders that keep their uniforms on userData (a common pattern here).
  const shaderUniforms = (material.userData?.shader as { uniforms?: Record<string, { value: unknown }> } | undefined)?.uniforms
  if (shaderUniforms) for (const name in shaderUniforms) pushUniformValue(out, shaderUniforms[name]?.value)
}

function effectivelyVisible(object: THREE.Object3D) {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) if (!node.visible) return false
  return true
}

/** Index of the first entry that differs (debug aid for demotions). */
function firstDifference(a: number[], b: number[]) {
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) if (a[index] !== b[index]) return index
  return -1
}

function sameArrays(a: number[], b: number[]) {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false
  return true
}

/** Light lists match with the position tolerance on every third-of-four entry block (see pushLights). */
function sameLights(a: number[], b: number[]) {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) {
    const x = a[index]!
    const y = b[index]!
    if (x === y) continue
    // Encoded positions are offset by 1e6 (see pushLights): those get the tolerance.
    if (Math.abs(x) >= 5e5 && Math.abs(x - y) <= LIGHT_POSITION_TOLERANCE) continue
    return false
  }
  return true
}

export class StaticBackdrop {
  readonly stats: StaticBackdropStats = { hits: 0, captures: 0, misses: 0, cached: 0, demoted: 0, active: false, demotedNames: [] }
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene: THREE.Scene
  private readonly camera: THREE.Camera
  private readonly quad: THREE.Mesh
  private readonly quadMaterial: THREE.ShaderMaterial
  private target: THREE.WebGLRenderTarget | null = null
  private entries: CachedMesh[] = []
  private lights: THREE.Light[] = []
  private readonly demoted = new WeakSet<THREE.Object3D>()
  private excludedMaterials = new Set<THREE.Material>()
  private framesSinceScan = Number.POSITIVE_INFINITY
  private sceneChildCount = -1
  /** Frame signature (camera, size, lights, environment) now, last frame, and at capture. */
  private frameSig: number[] = []
  private lastFrameSig: number[] = []
  private capturedFrameSig: number[] | null = null
  private lightSig: number[] = []
  private lastLightSig: number[] = []
  private capturedLightSig: number[] | null = null
  /** Mesh states at capture (one array per entry, same order as entries). */
  private capturedMeshSig: number[][] | null = null
  private hidden: THREE.Mesh[] = []
  private hiding = false
  private readonly sphere = new THREE.Sphere()
  private readonly size = new THREE.Vector2()

  /** Materials driven every frame (neon flicker loops), read on each re-scan: their meshes stay live. */
  private readonly liveMaterials: (() => Iterable<THREE.Material>) | null

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, liveMaterials?: () => Iterable<THREE.Material>) {
    this.liveMaterials = liveMaterials ?? null
    this.renderer = renderer
    this.scene = scene
    this.camera = camera
    this.quadMaterial = new THREE.ShaderMaterial({
      // (No glslVersion: three still compiles 300 es on WebGL2 and maps gl_FragColor; texelFetch and gl_FragDepth are core there.)
      name: 'StaticBackdropComposite',
      uniforms: {
        tColor: { value: null as THREE.Texture | null },
        tDepth: { value: null as THREE.Texture | null },
      },
      vertexShader: 'void main() {\n\tgl_Position = vec4( position.xy, 0.0, 1.0 );\n}',
      fragmentShader: [
        'uniform sampler2D tColor;',
        'uniform sampler2D tDepth;',
        'void main() {',
        '\tivec2 texel = ivec2( gl_FragCoord.xy );',
        '\tgl_FragColor = texelFetch( tColor, texel, 0 );',
        '\tgl_FragDepth = texelFetch( tDepth, texel, 0 ).r;',
        '}',
      ].join('\n'),
      depthTest: true,
      depthWrite: true,
      depthFunc: THREE.AlwaysDepth,
      blending: THREE.NoBlending,
      fog: false,
      lights: false,
      toneMapped: false,
    })
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.quadMaterial)
    this.quad.name = 'static-backdrop-composite'
    this.quad.frustumCulled = false
    this.quad.renderOrder = -1e9
    this.quad.matrixAutoUpdate = false
    this.quad.visible = false
    this.quad.userData.staticBackdrop = false
    scene.add(this.quad)
  }

  /** Drop the capture and re-scan the tagged roots (resize, theme, quality, anything the signature might miss). */
  invalidate() {
    this.capturedFrameSig = null
    this.capturedLightSig = null
    this.capturedMeshSig = null
    this.framesSinceScan = Number.POSITIVE_INFINITY
  }

  /**
   * Before the frame's scene draw. `target` is the buffer the scene pass draws
   * into (the composer's read buffer). True: the cache is in use this frame,
   * cached meshes are hidden and the composite quad is shown until finish().
   */
  prepare(wanted: boolean, target: THREE.WebGLRenderTarget | null): boolean {
    this.finish()
    if (!wanted || !target) {
      this.stats.active = false
      if (this.target) this.releaseTarget()
      return false
    }
    this.stats.active = true
    this.framesSinceScan += 1
    if (this.framesSinceScan >= RESCAN_FRAMES || this.scene.children.length !== this.sceneChildCount) this.rescan()
    if (this.entries.length === 0) return false

    // Frame signature: camera (exact), target size, environment, fog, background.
    const sig = this.frameSig
    sig.length = 0
    this.camera.updateMatrixWorld()
    for (const value of this.camera.matrixWorld.elements) sig.push(value)
    for (const value of (this.camera as THREE.PerspectiveCamera).projectionMatrix.elements) sig.push(value)
    sig.push(target.width, target.height, target.texture.type, target.depthTexture?.type ?? -1)
    sig.push(this.scene.environment?.id ?? -1, (this.scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity ?? 1)
    const fog = this.scene.fog
    if (fog) {
      pushColor(sig, fog.color)
      sig.push((fog as THREE.FogExp2).density ?? -1, (fog as THREE.Fog).near ?? -1, (fog as THREE.Fog).far ?? -1)
    }
    const background = this.scene.background
    if (background instanceof THREE.Color) pushColor(sig, background)
    else sig.push((background as THREE.Texture | null)?.id ?? -1)
    sig.push(this.renderer.toneMappingExposure)
    this.pushLights()

    // Cached meshes: their own state; a mesh that keeps changing goes live.
    let demotedAny = false
    let meshChanged = false
    for (const entry of this.entries) {
      const swap = entry.prev
      entry.prev = entry.cur
      entry.cur = swap
      this.meshState(entry.mesh, entry.cur)
      if (entry.prev.length === 0 || sameArrays(entry.prev, entry.cur)) {
        entry.changes = 0
      } else {
        meshChanged = true
        entry.changes += 1
        if (entry.changes >= DEMOTE_AFTER_CHANGES) {
          this.demoted.add(entry.mesh)
          this.stats.demoted += 1
          if (this.stats.demotedNames.length < 64) this.stats.demotedNames.push(`${entry.mesh.name || '?'}<${entry.mesh.parent?.name || '?'}:${firstDifference(entry.prev, entry.cur)}`)
          demotedAny = true
        }
      }
    }
    if (demotedAny) {
      this.invalidate()
      this.rescan()
      this.swapFrameSig()
      return false
    }

    const matchesCapture = this.capturedFrameSig !== null
      && sameArrays(this.capturedFrameSig, sig)
      && this.capturedLightSig !== null
      && sameLights(this.capturedLightSig, this.lightSig)
      && this.capturedMeshSig !== null
      && this.meshesMatchCapture()
    if (!matchesCapture) {
      const steady = !meshChanged && sameArrays(this.lastFrameSig, sig) && sameLights(this.lastLightSig, this.lightSig)
      if (!steady) {
        this.stats.misses += 1
        this.swapFrameSig()
        return false
      }
      this.capture(target)
    } else {
      this.stats.hits += 1
    }
    this.swapFrameSig()

    // Use it: hide the cached meshes, show the composite.
    const captured = this.target!
    this.quadMaterial.uniforms.tColor!.value = captured.texture
    this.quadMaterial.uniforms.tDepth!.value = captured.depthTexture
    this.hidden.length = 0
    for (const entry of this.entries) {
      if (!entry.mesh.visible) continue
      entry.mesh.visible = false
      this.hidden.push(entry.mesh)
    }
    this.quad.visible = true
    this.hiding = true
    return true
  }

  /** After the scene draw: put the cached meshes back (always safe to call). */
  finish() {
    if (!this.hiding) return
    for (const mesh of this.hidden) mesh.visible = true
    this.hidden.length = 0
    this.quad.visible = false
    this.hiding = false
  }

  dispose() {
    this.finish()
    this.releaseTarget()
    this.scene.remove(this.quad)
    this.quad.geometry.dispose()
    this.quadMaterial.dispose()
    this.entries = []
  }

  private swapFrameSig() {
    const last = this.lastFrameSig
    this.lastFrameSig = this.frameSig
    this.frameSig = last
    const lastLights = this.lastLightSig
    this.lastLightSig = this.lightSig
    this.lightSig = lastLights
  }

  private meshesMatchCapture() {
    const captured = this.capturedMeshSig!
    if (captured.length !== this.entries.length) return false
    for (let index = 0; index < captured.length; index += 1) if (!sameArrays(captured[index]!, this.entries[index]!.cur)) return false
    return true
  }

  private pushLights() {
    const out = this.lightSig
    out.length = 0
    for (const light of this.lights) {
      const visible = effectivelyVisible(light) && light.parent !== null
      out.push(light.id, visible ? 1 : 0)
      if (!visible) continue
      light.updateMatrixWorld()
      const e = light.matrixWorld.elements
      // Positions carry a 1e6 offset so sameLights can give them the sway tolerance.
      out.push(e[12]! + 1e6, e[13]! + 1e6, e[14]! + 1e6)
      pushColor(out, light.color)
      out.push(light.intensity)
      const spot = light as THREE.SpotLight
      if (spot.isSpotLight) {
        spot.target.updateMatrixWorld()
        const t = spot.target.matrixWorld.elements
        out.push(t[12]! + 1e6, t[13]! + 1e6, t[14]! + 1e6, spot.angle, spot.penumbra, spot.distance, spot.decay)
      }
      const point = light as THREE.PointLight
      if (point.isPointLight) out.push(point.distance, point.decay)
      const hemi = light as THREE.HemisphereLight
      if (hemi.isHemisphereLight) pushColor(out, hemi.groundColor)
    }
  }

  private meshState(mesh: THREE.Mesh, out: number[]) {
    out.length = 0
    out.push(effectivelyVisible(mesh) ? 1 : 0, mesh.geometry.id)
    for (const value of mesh.matrixWorld.elements) out.push(value)
    const material = mesh.material
    if (Array.isArray(material)) for (const item of material) pushMaterial(out, item)
    else pushMaterial(out, material)
  }

  private cacheable(mesh: THREE.Mesh, frusta: THREE.Frustum[], anyPointShadow: boolean) {
    if (this.demoted.has(mesh)) return false
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || (mesh as unknown as { isBatchedMesh?: boolean }).isBatchedMesh) return false
    if (mesh.morphTargetInfluences && mesh.morphTargetInfluences.length > 0) return false
    if (mesh.children.length > 0) return false
    if (mesh.castShadow) return false
    if (mesh.onBeforeRender !== defaultOnBeforeRender) return false
    if (mesh.layers.mask !== 1 && mesh.layers.mask !== (1 | (1 << STATIC_BACKDROP_LAYER))) return false
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const material of materials) {
      if (this.excludedMaterials.has(material)) return false
      if (material.transparent || !material.depthWrite || !material.depthTest) return false
      if (material.blending !== THREE.NormalBlending && material.blending !== THREE.NoBlending) return false
      if (material.colorWrite === false) return false
      if (material.userData?.staticBackdrop === false) return false
    }
    if (mesh.receiveShadow) {
      if (anyPointShadow) return false
      if (frusta.length > 0) {
        if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere()
        const bounds = mesh.geometry.boundingSphere
        if (!bounds) return false
        this.sphere.copy(bounds).applyMatrix4(mesh.matrixWorld)
        this.sphere.radius += SHADOW_FRUSTUM_MARGIN
        for (const frustum of frusta) if (frustum.intersectsSphere(this.sphere)) return false
      }
    }
    return true
  }

  private rescan() {
    this.framesSinceScan = 0
    this.sceneChildCount = this.scene.children.length
    this.excludedMaterials = new Set(this.liveMaterials ? this.liveMaterials() : [])
    // Lights, and the frusta their shadows reach.
    const lights: THREE.Light[] = []
    const frusta: THREE.Frustum[] = []
    let anyPointShadow = false
    this.scene.traverse(object => {
      const light = object as THREE.Light & { shadow?: THREE.LightShadow }
      if (!light.isLight) return
      lights.push(light)
      if (!light.castShadow || !light.shadow) return
      if ((light as THREE.PointLight).isPointLight) {
        anyPointShadow = true
        return
      }
      light.updateMatrixWorld()
      ;(light as THREE.SpotLight).target?.updateMatrixWorld()
      light.shadow.updateMatrices(light)
      frusta.push(light.shadow.getFrustum().clone())
    })
    this.lights = lights
    // Tagged roots and their cacheable meshes.
    const previous = new Map(this.entries.map(entry => [entry.mesh, entry]))
    const entries: CachedMesh[] = []
    const visit = (object: THREE.Object3D, tagged: boolean) => {
      const flag = object.userData?.staticBackdrop
      if (flag === false) return
      const inside = tagged || flag === true
      const mesh = object as THREE.Mesh
      if (inside && mesh.isMesh && this.cacheable(mesh, frusta, anyPointShadow)) {
        entries.push(previous.get(mesh) ?? { mesh, prev: [], cur: [], changes: 0 })
      }
      for (const child of object.children) visit(child, inside)
    }
    visit(this.scene, false)
    // Layers: the capture camera sees the cached meshes and every light; nothing else.
    for (const entry of previous.values()) entry.mesh.layers.disable(STATIC_BACKDROP_LAYER)
    for (const entry of entries) entry.mesh.layers.enable(STATIC_BACKDROP_LAYER)
    for (const light of lights) light.layers.enable(STATIC_BACKDROP_LAYER)
    const changed = entries.length !== this.entries.length || entries.some((entry, index) => this.entries[index] !== entry)
    this.entries = entries
    this.stats.cached = entries.length
    if (changed) {
      this.capturedFrameSig = null
      this.capturedMeshSig = null
    }
  }

  private ensureTarget(width: number, height: number, source: THREE.WebGLRenderTarget) {
    const type = source.texture.type
    const depthType = source.depthTexture?.type ?? THREE.UnsignedIntType
    const current = this.target
    if (current && current.width === width && current.height === height && current.texture.type === type && current.depthTexture?.type === depthType) return current
    this.releaseTarget()
    const depthTexture = new THREE.DepthTexture(width, height, depthType)
    const target = new THREE.WebGLRenderTarget(width, height, {
      type,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
      depthBuffer: true,
      depthTexture,
    })
    target.texture.name = 'StaticBackdrop.color'
    this.target = target
    return target
  }

  private capture(source: THREE.WebGLRenderTarget) {
    const renderer = this.renderer
    const target = this.ensureTarget(source.width, source.height, source)
    for (const light of this.lights) light.layers.enable(STATIC_BACKDROP_LAYER)
    const camera = this.camera
    const savedMask = camera.layers.mask
    const savedTarget = renderer.getRenderTarget()
    const savedAutoClear = renderer.autoClear
    const shadowMap = renderer.shadowMap
    const savedShadowUpdate = shadowMap.needsUpdate
    const savedShadowAuto = shadowMap.autoUpdate
    // A capture must never re-render the shadow maps (it sees only the room).
    shadowMap.needsUpdate = false
    shadowMap.autoUpdate = false
    camera.layers.set(STATIC_BACKDROP_LAYER)
    try {
      renderer.setRenderTarget(target)
      renderer.autoClear = true
      renderer.clear(true, true, true)
      renderer.render(this.scene, camera)
    } finally {
      camera.layers.mask = savedMask
      renderer.setRenderTarget(savedTarget)
      renderer.autoClear = savedAutoClear
      shadowMap.needsUpdate = savedShadowUpdate
      shadowMap.autoUpdate = savedShadowAuto
    }
    this.stats.captures += 1
    this.capturedFrameSig = this.frameSig.slice()
    this.capturedLightSig = this.lightSig.slice()
    this.capturedMeshSig = this.entries.map(entry => entry.cur.slice())
  }

  private releaseTarget() {
    if (!this.target) return
    this.target.depthTexture?.dispose()
    this.target.dispose()
    this.target = null
    this.capturedFrameSig = null
    this.capturedMeshSig = null
  }
}
