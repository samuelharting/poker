import * as THREE from 'three'
import { FAR_DETAIL_LAYER } from './drawBudget'
import { isCanvasUnpainted } from './texturePaintQueue'

/**
 * Shader warm-up that never freezes the page.
 *
 * Linking one lit program costs 0.3-1 s of driver time on Windows (ANGLE
 * compiles HLSL), and 2-4 s for the avatar shaders. three links lazily: the
 * first draw (or the first getUniforms call) with a program blocks the main
 * thread until its link is done. The room has ~90 programs, so a blocking
 * warm-up was a 10 s frozen tab at load and a multi-second stall whenever a
 * player sat down.
 *
 * With KHR_parallel_shader_compile the browser links in the background and
 * reports when a program is done. So: start every link up front
 * (startCompile), keep the thing that needs it undrawn, and ask the gate each
 * frame whether the links have finished. Nothing waits on the GPU; the page
 * stays live. Without the extension every program reports ready at once and
 * the first draw blocks exactly as it used to.
 */

interface LinkedProgram {
  /** three's creation counter. */
  id?: number
  isReady?: () => boolean
  getUniforms?: () => unknown
}

/** Programs known to be linked, with their first-use work done (every gate and guard shares what it learns). */
const finishedPrograms = new WeakSet<object>()

/**
 * Compiles still to be started. three builds and sends a program's source in
 * 5-10 ms, and the room has a hundred: started one after the other in a single
 * task they froze the page for most of a second before the driver even began.
 */
export class CompileQueue {
  private readonly jobs: Array<() => void> = []

  add(job: () => void) {
    this.jobs.push(job)
  }

  get length() {
    return this.jobs.length
  }

  /** Starts compiles until `budgetMs` is spent. @returns how many are left. */
  run(budgetMs: number): number {
    const start = performance.now()
    while (this.jobs.length > 0) {
      try {
        this.jobs.shift()!()
      } catch (error) {
        console.warn('Shader warm-up failed; it will compile on first draw.', error)
      }
      if (performance.now() - start >= budgetMs) break
    }
    return this.jobs.length
  }
}

/** Draws per queued compile call (each call also gathers the room's lights once). */
const COMPILE_SLICE = 3

/** What about a mesh (besides its material) picks its program. */
function meshKind(object: THREE.Object3D) {
  const mesh = object as THREE.InstancedMesh & THREE.SkinnedMesh
  const { attributes, morphAttributes } = mesh.geometry
  return `${object.type}${mesh.isInstancedMesh ? (mesh.instanceColor ? 'c' : 'i') : ''}${mesh.isSkinnedMesh ? 's' : ''}|${morphAttributes.position?.length ?? 0},${morphAttributes.normal?.length ?? 0},${morphAttributes.color?.length ?? 0}|${attributes.tangent ? 1 : 0}${attributes.normal ? 1 : 0}${attributes.uv ? 1 : 0}${attributes.color?.itemSize ?? 0}`
}

/**
 * `root` for renderer.compile, visiting one mesh per material and kind of mesh:
 * three works out ~200 parameters for every mesh it visits, and the chips,
 * links and boards of one material all come to the same program. What is never drawn is left out:
 * decor the theme hides (`userData.themeHidden`) and things that link after the room is up
 * (`userData.linkLater`; asked for by themselves they do link).
 */
function distinctDraws(root: THREE.Object3D, targetScene: THREE.Object3D, camera: THREE.Camera): THREE.Object3D {
  // (Far detail is off on the low tiers, not gone: it may come back.)
  const drawnLayers = camera.layers.mask | (1 << FAR_DETAIL_LAYER)
  return {
    traverse(visit: (object: THREE.Object3D) => void) {
      const seen = new Map<THREE.Material | THREE.Material[], Set<string>>()
      const walk = (object: THREE.Object3D) => {
        if (object.userData.themeHidden || (object.userData.linkLater && object !== root)) return
        look(object)
        for (const child of object.children) walk(child)
      }
      const look = (object: THREE.Object3D) => {
        const { geometry, material } = object as THREE.Mesh
        if (!material || !geometry) return
        // The stand-ins the instancers draw for (chips, chairs) are on a layer no camera sees.
        if ((object.layers.mask & drawnLayers) === 0) return
        const kind = meshKind(object)
        let kinds = seen.get(material)
        if (!kinds) seen.set(material, kinds = new Set())
        if (kinds.has(kind)) return
        kinds.add(kind)
        visit(object)
      }
      walk(root)
    },
    traverseVisible(visit: (object: THREE.Object3D) => void) {
      // (compile() takes the target scene's lights itself: only a separate object adds its own.)
      if (root !== targetScene) root.traverseVisible(visit)
    },
  } as unknown as THREE.Object3D
}

/** Roughly how long a draw's program takes to link, against the others. */
function linkWeight(mesh: THREE.Mesh) {
  const material = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshPhysicalMaterial | undefined
  if (!material) return 0
  if (!material.isMeshStandardMaterial) return 1
  const skinned = (mesh as THREE.Mesh & { isSkinnedMesh?: boolean }).isSkinnedMesh || mesh.morphTargetInfluences !== undefined
  return 3 + (material.isMeshPhysicalMaterial ? 1 : 0) + (material.sheen > 0 ? 3 : 0) + (material.clearcoat > 0 ? 2 : 0) + (skinned ? 5 : 0)
}

/** Creates the programs `object` needs for `target` and starts their links (spread over `queue` when given). Never waits for them. */
export function startCompile(
  renderer: THREE.WebGLRenderer,
  object: THREE.Object3D,
  camera: THREE.Camera,
  scene: THREE.Scene,
  target: THREE.WebGLRenderTarget | null,
  queue?: CompileQueue
) {
  const compile = (root: THREE.Object3D) => {
    const previous = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(target)
      renderer.compile(root, camera, scene)
    } finally {
      renderer.setRenderTarget(previous)
    }
  }
  const draws = distinctDraws(object, scene, camera)
  if (!queue) {
    compile(draws)
    return
  }
  const objects: THREE.Object3D[] = []
  draws.traverse(draw => { objects.push(draw) })
  // The slowest links first: they run side by side, and one that starts last is one everybody waits for.
  const weights = new Map(objects.map(draw => [draw, linkWeight(draw as THREE.Mesh)]))
  objects.sort((a, b) => weights.get(b)! - weights.get(a)!)
  for (let from = 0; from < objects.length; from += COMPILE_SLICE) {
    const slice = objects.slice(from, from + COMPILE_SLICE)
    queue.add(() => compile({
      traverse: (visit: (object: THREE.Object3D) => void) => slice.forEach(visit),
      traverseVisible: () => {},
    } as unknown as THREE.Object3D))
  }
}

interface GpuQueue { newest: number; fence: WebGLSync | null }
const gpuQueues = new WeakMap<THREE.WebGLRenderer, GpuQueue>()

/**
 * Has the GPU process worked through the shaders handed to it so far? Any
 * question about a program (even "is it done?") first waits for everything
 * queued before it: right after a hundred links were started, the first ask
 * froze the page for a second. A fence can be watched without waiting, so
 * nothing is asked until it has been passed.
 */
export function gpuCaughtUp(renderer: THREE.WebGLRenderer): boolean {
  const gl = typeof renderer.getContext === 'function' ? renderer.getContext() as WebGL2RenderingContext : null
  if (!gl || typeof gl.fenceSync !== 'function') return true
  let queue = gpuQueues.get(renderer)
  if (!queue) gpuQueues.set(renderer, queue = { newest: -1, fence: null })
  let newest = -1
  for (const program of renderer.info.programs ?? []) newest = Math.max(newest, (program as unknown as { id: number }).id)
  if (newest > queue.newest) {
    queue.newest = newest
    if (queue.fence) gl.deleteSync(queue.fence)
    queue.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl.flush()
    return false
  }
  if (!queue.fence) return true
  const status = gl.getSyncParameter(queue.fence, gl.SYNC_STATUS) as number
  if (status === gl.UNSIGNALED && !gl.isContextLost()) return false
  gl.deleteSync(queue.fence)
  queue.fence = null
  return true
}

/**
 * Tracks which of the renderer's programs have finished linking. A finished
 * program also gets its first-use work (uniform lookups) done here, a few
 * milliseconds per call, so the first frame that draws with it is a normal one.
 *
 * Asking the driver whether a link is done is a synchronous round trip to the
 * GPU process (~1 ms each while it is busy compiling): with a hundred programs
 * in flight, asking about each of them every frame cost more main-thread time
 * than the links themselves. So the gate asks rarely, in creation order, and
 * stops after a few programs that are still linking (links finish roughly in the
 * order they were started).
 */
const UNFINISHED_ASKS = 3

export class ProgramGate {
  private readonly finished = finishedPrograms
  private lastStatusAt = Number.NEGATIVE_INFINITY

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    /** How often link status is asked of the GPU process. */
    private readonly statusIntervalMs = 120
  ) {}

  /** The newest program there is: what something just compiled has to wait for (see `readyThrough`). */
  newest(): number {
    let newest = -1
    for (const program of (this.renderer.info.programs ?? []) as unknown as LinkedProgram[]) newest = Math.max(newest, program.id ?? 0)
    return newest
  }

  /** The programs still linking that came after `since`, or that something under `root` draws with. */
  unfinishedFor(root: THREE.Object3D, since: number): Set<object> {
    const wanted = new Set<object>()
    for (const program of (this.renderer.info.programs ?? []) as unknown as LinkedProgram[]) {
      if ((program.id ?? 0) > since && !this.finished.has(program)) wanted.add(program)
    }
    root.traverse(object => {
      const { material } = object as THREE.Mesh
      if (!material) return
      for (const one of Array.isArray(material) ? material : [material]) {
        const { currentProgram } = this.renderer.properties.get(one) as ProgramProperties
        if (currentProgram && !this.finished.has(currentProgram)) wanted.add(currentProgram)
      }
    })
    return wanted
  }

  /** Are all of these linked? (A program thrown away since does not hold anybody up.) */
  allFinished(wanted: ReadonlySet<object>): boolean {
    if (wanted.size === 0) return true
    for (const program of this.renderer.info.programs ?? []) if (wanted.has(program) && !this.finished.has(program)) return false
    return true
  }

  /**
   * @returns how many programs are not ready to draw with yet (0 = go).
   * `now` is performance.now(); `budgetMs` caps the work done per call.
   */
  poll(now: number, budgetMs = 5): number {
    const programs = (this.renderer.info.programs ?? []) as unknown as LinkedProgram[]
    let unfinished = 0
    for (const program of programs) if (!this.finished.has(program)) unfinished += 1
    if (unfinished === 0 || now - this.lastStatusAt < this.statusIntervalMs) return unfinished
    this.lastStatusAt = now
    if (!gpuCaughtUp(this.renderer)) return unfinished
    const start = performance.now()
    let linking = 0
    for (const program of programs) {
      if (this.finished.has(program)) continue
      let ready = true
      try {
        ready = program.isReady ? program.isReady() : true
      } catch {
        ready = true
      }
      if (!ready) {
        linking += 1
        // The rest are asked about next time.
        if (linking >= UNFINISHED_ASKS) break
        continue
      }
      try {
        program.getUniforms?.()
      } catch {
        // A failed program reports itself on first draw; it must not hold the gate shut.
      }
      this.finished.add(program)
      unfinished -= 1
      if (performance.now() - start > budgetMs) {
        // More may be ready: look again on the next call rather than after the full interval.
        this.lastStatusAt = Number.NEGATIVE_INFINITY
        break
      }
    }
    return unfinished
  }
}

/** three's own table (WebGLShadowMap): which side of a material casts. */
const SHADOW_SIDE: Record<number, THREE.Side> = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide }

/** The parts of a material that pick its program and can change without a version bump. */
function programFlags(material: THREE.Material) {
  const lit = material as THREE.MeshStandardMaterial
  return material.side | (lit.map ? 4 : 0) | (material.alphaTest > 0 ? 8 : 0) | (material.transparent ? 16 : 0) | (lit.alphaMap ? 32 : 0)
}

interface GuardedPair {
  material: THREE.Material
  geometry: THREE.BufferGeometry
  version: number
  flags: number
  /** Null once its program is linked and in use. */
  waiting: LinkedProgram | null
  since: number
  askedAt: number
}

/** Longest an object stays undrawn for its link; after that it draws (and blocks) as three always did. */
const GUARD_MAX_WAIT_MS = 15_000
/** How often the driver is asked whether one waiting program is done. */
const GUARD_ASK_MS = 60
/** First-use work (uniform lookups) the guard lets into one frame, in milliseconds. */
const GUARD_FIRST_USE_BUDGET_MS = 5

function markLate(name: string) {
  if (typeof performance.mark === 'function') performance.mark(`p3d-late:${name}`)
}

type RenderBufferDirect = THREE.WebGLRenderer['renderBufferDirect']
interface ProgramProperties { currentProgram?: LinkedProgram }

/**
 * The safety net under every warm-up: an object whose program is still linking
 * is simply not drawn yet, instead of freezing the page until the driver is
 * done (a first shot glass, a fist, a material that just became see-through
 * used to cost 0.4-7 s mid-hand).
 *
 * three asks for a program and blocks on it inside the same call, so the guard
 * sits in front of renderer.renderBufferDirect (the scene, contact-shadow and
 * shadow-map passes all draw through it): the first time an object meets a
 * material it has the program created without waiting (renderer.compile for
 * that one object), and lets the draw through once it is linked. Everything
 * already seen costs one lookup.
 */
export class LinkGuard {
  private readonly pairs = new WeakMap<THREE.Object3D, GuardedPair[]>()
  private readonly native: RenderBufferDirect
  private readonly lights: THREE.Object3D[] = []
  private readonly depthMaterials = new Map<number, THREE.MeshDepthMaterial>()
  private readonly casterMaterials = new Map<string, THREE.MeshDepthMaterial>()
  private readonly bufferTarget = new THREE.WebGLRenderTarget(1, 1)
  private lightsFrame = -1
  private budgetFrame = -1
  private budgetLeft = 0
  /** Draws skipped so far because their program was still linking (diagnostics). */
  skipped = 0

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera
  ) {
    this.native = renderer.renderBufferDirect
    renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      // Full-screen passes and environment bakes draw their own little scenes: never skip those.
      const shadowPass = (scene as THREE.Scene | null) === null
      if ((shadowPass || (scene as THREE.Object3D) === this.scene) && !this.ready(material, geometry, object, shadowPass)) {
        this.skipped += 1
        return
      }
      this.native.call(renderer, camera, scene, geometry, material, object, group)
    }
  }

  dispose() {
    this.renderer.renderBufferDirect = this.native
    this.depthMaterials.forEach(material => material.dispose())
    this.depthMaterials.clear()
    this.casterMaterials.forEach(material => material.dispose())
    this.casterMaterials.clear()
    this.bufferTarget.dispose()
  }

  private ready(material: THREE.Material, geometry: THREE.BufferGeometry, object: THREE.Object3D, shadowPass: boolean): boolean {
    let list = this.pairs.get(object)
    if (list === undefined) this.pairs.set(object, list = [])
    const flags = programFlags(material)
    let pair: GuardedPair | undefined
    for (const entry of list) {
      if (entry.material === material && entry.flags === flags) {
        pair = entry
        break
      }
    }
    // (A two-sided see-through material is drawn back then front, which bumps its version every
    // frame: with the same flags that is not a new program.)
    if (pair && pair.geometry === geometry && (pair.version === material.version || material.transparent)) {
      if (pair.waiting === null) return true
      return this.settle(pair, performance.now())
    }
    let program: LinkedProgram | undefined
    try {
      program = this.request(material, object, shadowPass)
    } catch {
      return true
    }
    if (!pair) {
      // (An object meets its own materials, the contact-shadow one and a shadow one: a few.)
      if (list.length >= 12) list.shift()
      list.push(pair = { material, geometry, version: 0, flags, waiting: null, since: 0, askedAt: 0 })
    }
    const now = performance.now()
    pair.geometry = geometry
    pair.version = material.version
    pair.since = now
    pair.askedAt = Number.NEGATIVE_INFINITY
    pair.waiting = program && !this.finished.has(program) ? program : null
    if (pair.waiting && !this.settle(pair, now)) {
      // Something no warm-up knew about: named on the timeline for scripts/probe-game.mjs.
      markLate(`${object.name || object.parent?.name || object.type}/${material.name || material.type}`)
      return false
    }
    return true
  }

  private readonly finished = finishedPrograms

  private settle(pair: GuardedPair, now: number): boolean {
    const program = pair.waiting!
    if (!this.finished.has(program) && now - pair.since < GUARD_MAX_WAIT_MS) {
      if (now - pair.askedAt < GUARD_ASK_MS) return false
      pair.askedAt = now
      if (!gpuCaughtUp(this.renderer) || (program.isReady && !program.isReady())) return false
      const frame = this.renderer.info.render.frame
      if (frame !== this.budgetFrame) {
        this.budgetFrame = frame
        this.budgetLeft = GUARD_FIRST_USE_BUDGET_MS
      }
      if (this.budgetLeft <= 0) {
        pair.askedAt = Number.NEGATIVE_INFINITY
        return false
      }
      const start = performance.now()
      try {
        program.getUniforms?.()
      } catch {
        // Reports itself on the draw.
      }
      this.budgetLeft -= performance.now() - start
    }
    this.finished.add(program)
    pair.waiting = null
    return true
  }

  /** Has three create (not wait for) the program `object` needs with `material`, the way this pass draws it. */
  private request(material: THREE.Material, object: THREE.Object3D, shadowPass: boolean): LinkedProgram | undefined {
    const mesh = object as THREE.Mesh
    const own = mesh.material
    mesh.material = material
    try {
      this.compile(visit => visit(object), shadowPass)
    } finally {
      mesh.material = own
    }
    return (this.renderer.properties.get(material) as ProgramProperties).currentProgram
  }

  /** renderer.compile for just the objects `each` visits, with the room's lights (looked up once per frame). */
  private compile(each: (visit: (object: THREE.Object3D) => void) => void, shadowPass: boolean) {
    const { scene } = this
    const frame = this.renderer.info.render.frame
    if (frame !== this.lightsFrame) {
      this.lightsFrame = frame
      this.lights.length = 0
      scene.traverseVisible(object => { if ((object as THREE.Light).isLight) this.lights.push(object) })
    }
    const only = { traverse: each, traverseVisible: () => {} } as unknown as THREE.Object3D
    const { fog } = scene
    // The shadow pass draws without the scene, so without its fog.
    if (shadowPass) scene.fog = null
    scene.traverseVisible = visit => { this.lights.forEach(visit) }
    try {
      this.renderer.compile(only, this.camera, scene)
    } finally {
      delete (scene as Partial<THREE.Scene>).traverseVisible
      scene.fog = fog
    }
  }

  /**
   * Starts the links the shadow map needs for the casters under `root`:
   * compile() never visits its depth materials, so they used to link on the
   * first frame each kind of caster was drawn.
   */
  startShadowCompile(root: THREE.Object3D, queue?: CompileQueue) {
    if (!this.renderer.shadowMap.enabled) return
    const jobs: Array<{ mesh: THREE.Mesh; material: THREE.Material }> = []
    root.traverse(object => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh || !mesh.castShadow || !mesh.material) return
      const own = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      // three casts everything with one shared depth material and looks its program up again every
      // time the kind of mesh changes from one caster to the next. A material per kind keeps its
      // program. (Not for alpha-cut casters: those need their own map, which three gives them.)
      if (!mesh.customDepthMaterial && own.every(material => !(material.alphaTest > 0) && !material.alphaToCoverage)) {
        const first = own[0] as THREE.MeshStandardMaterial
        const side = first.shadowSide ?? SHADOW_SIDE[first.side]!
        const kind = `${meshKind(mesh)}|${side}${first.map ? 'm' : ''}`
        let shared = this.casterMaterials.get(kind)
        if (!shared) {
          // (three copies the side and the map over from the caster before each draw: start out the same.)
          shared = new THREE.MeshDepthMaterial({ side, map: first.map ?? null })
          this.casterMaterials.set(kind, shared)
        }
        mesh.customDepthMaterial = shared
      }
      for (const material of own) jobs.push({ mesh, material: mesh.customDepthMaterial ?? this.depthMaterialFor(material) })
    })
    // One caster per kind of program (three keeps a depth program per kind of mesh, not per caster).
    const kinds = new Map<string, { mesh: THREE.Mesh; material: THREE.Material }>()
    for (const job of jobs) kinds.set(`${job.material.uuid}|${meshKind(job.mesh)}`, job)
    for (const { mesh, material } of kinds.values()) {
      const compile = () => {
        // (Into a buffer, as the shadow map is: the canvas would pick another variant.)
        const previous = this.renderer.getRenderTarget()
        const own = mesh.material
        this.renderer.setRenderTarget(this.bufferTarget)
        mesh.material = material
        try {
          this.compile(visit => visit(mesh), true)
        } finally {
          mesh.material = own
          this.renderer.setRenderTarget(previous)
        }
      }
      if (queue) queue.add(compile)
      else compile()
    }
  }

  /** A depth material with the program three's shadow pass will pick for `material` (kept, so the program stays alive). */
  private depthMaterialFor(material: THREE.Material) {
    const lit = material as THREE.MeshStandardMaterial
    const side = material.shadowSide ?? SHADOW_SIDE[material.side]!
    const key = side | (lit.map ? 4 : 0) | (material.alphaTest > 0 ? 8 : 0) | (lit.alphaMap ? 16 : 0)
    let depth = this.depthMaterials.get(key)
    if (!depth) {
      depth = new THREE.MeshDepthMaterial()
      depth.side = side
      depth.map = lit.map ?? null
      depth.alphaMap = lit.alphaMap ?? null
      depth.alphaTest = material.alphaTest
      this.depthMaterials.set(key, depth)
    }
    return depth
  }
}

/** Adds every texture the materials under `root` sample (maps and shader uniforms) to `into`, but not those of decor the theme never shows. */
export function collectTextures(root: THREE.Object3D, into: Set<THREE.Texture>) {
  const visit = (material: THREE.Material | null | undefined) => {
    if (!material) return
    const fields = material as unknown as Record<string, unknown>
    for (const key in fields) {
      const value = fields[key] as THREE.Texture | null | undefined
      if (value && value.isTexture === true) into.add(value)
    }
    const uniforms = (material as THREE.ShaderMaterial).uniforms
    if (uniforms) {
      for (const key in uniforms) {
        const value = uniforms[key]?.value as THREE.Texture | null | undefined
        if (value && value.isTexture === true) into.add(value)
      }
    }
  }
  const walk = (object: THREE.Object3D) => {
    if (object.userData.themeHidden) return
    const material = (object as THREE.Mesh).material
    if (Array.isArray(material)) material.forEach(visit)
    else visit(material)
    for (const child of object.children) walk(child)
  }
  walk(root)
}

function canUploadNow(texture: THREE.Texture) {
  if ((texture as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture) return false
  if ((texture as THREE.VideoTexture).isVideoTexture) return false
  const image = texture.image as { complete?: boolean; width?: number } | null | undefined
  if (!image) return false
  if (image.complete === false) return false
  return true
}

/**
 * Uploads queued textures to the GPU until `budgetMs` is spent, so the first
 * frame that draws them does not pay for all of them at once (a canvas upload
 * with mipmaps is 5-20 ms). Already-current textures cost nothing.
 *
 * With `skipUnpainted`, a texture whose canvas is still waiting for its pixels
 * (texturePaintQueue.ts) stays in `pending` for a later call instead of going
 * up blank: the rest can upload while the bakes are still running.
 * @returns how many are left in `pending`.
 */
export function uploadTextures(renderer: THREE.WebGLRenderer, pending: THREE.Texture[], budgetMs: number, skipUnpainted = false) {
  const start = performance.now()
  const later: THREE.Texture[] = []
  while (pending.length > 0) {
    const texture = pending.pop()!
    if (skipUnpainted && isCanvasUnpainted(texture.image)) {
      later.push(texture)
      continue
    }
    if (canUploadNow(texture)) {
      try {
        renderer.initTexture(texture)
      } catch {
        // Uploads again (and reports) on first draw.
      }
    }
    if (performance.now() - start >= budgetMs) break
  }
  for (const texture of later) pending.push(texture)
  return pending.length
}

const sampledVertex = new THREE.Vector3()
const BOUND_SAMPLES = 32

/**
 * Gives every skinned mesh under `root` its bounding sphere from a few posed
 * vertices. three poses all of them in JavaScript the first time it sorts the
 * mesh (even an uncullable one), 20-60 ms per person on their first frame;
 * only the rough centre is ever used.
 */
export function primeSkinnedBounds(root: THREE.Object3D) {
  root.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (!mesh.isSkinnedMesh || mesh.boundingSphere !== null) return
    const count = mesh.geometry.getAttribute('position')?.count ?? 0
    const box = new THREE.Box3()
    for (let sample = 0; sample < Math.min(BOUND_SAMPLES, count); sample += 1) {
      mesh.getVertexPosition(Math.floor((sample * count) / BOUND_SAMPLES) % count, sampledVertex)
      box.expandByPoint(sampledVertex)
    }
    const sphere = new THREE.Sphere()
    if (!box.isEmpty()) box.getBoundingSphere(sphere)
    // Sampled, so a little generous.
    sphere.radius *= 1.4
    mesh.boundingSphere = sphere
  })
}
