import * as THREE from 'three'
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
  isReady?: () => boolean
  getUniforms?: () => unknown
}

/** Creates the programs `object` needs for `target` and starts their links. Never waits for them. */
export function startCompile(
  renderer: THREE.WebGLRenderer,
  object: THREE.Object3D,
  camera: THREE.Camera,
  scene: THREE.Scene,
  target: THREE.WebGLRenderTarget | null
) {
  const previous = renderer.getRenderTarget()
  try {
    renderer.setRenderTarget(target)
    if (object === scene) renderer.compile(scene, camera)
    else renderer.compile(object, camera, scene)
  } finally {
    renderer.setRenderTarget(previous)
  }
}

/**
 * Starts the links a pass that draws the scene with one override material
 * will need (the AO pass's normal material: one program per mesh kind, plain,
 * skinned, morphed, instanced). compile() only looks at each mesh's own
 * material, so the override is lent to every mesh for the duration of the call.
 */
export function startOverrideCompile(
  renderer: THREE.WebGLRenderer,
  root: THREE.Object3D,
  camera: THREE.Camera,
  scene: THREE.Scene,
  target: THREE.WebGLRenderTarget | null,
  override: THREE.Material,
  skip: (object: THREE.Object3D) => boolean
) {
  const lent: Array<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }> = []
  root.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || skip(object)) return
    lent.push({ mesh, material: mesh.material })
    mesh.material = override
  })
  try {
    // Meshes that kept their own material are already compiled for this kind
    // of target: visiting them again only finds their cached programs.
    if (lent.length > 0) startCompile(renderer, root, camera, scene, target)
  } finally {
    for (const { mesh, material } of lent) mesh.material = material
  }
}

/**
 * Tracks which of the renderer's programs have finished linking. A finished
 * program also gets its first-use work (uniform lookups) done here, a few
 * milliseconds per call, so the first frame that draws with it is a normal one.
 *
 * Asking the driver whether a link is done is a synchronous round trip to the
 * GPU process (~1 ms each while it is busy compiling): with a hundred programs
 * in flight, asking about each of them every frame cost more main-thread time
 * than the links themselves. So the gate asks rarely and in creation order,
 * and stops at the first program that is still linking (links finish roughly in
 * the order they were started; everything has to be done before the gate opens
 * anyway).
 */
export class ProgramGate {
  private readonly finished = new WeakSet<object>()
  private lastStatusAt = Number.NEGATIVE_INFINITY

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    /** How often link status is asked of the GPU process. */
    private readonly statusIntervalMs = 120
  ) {}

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
    const start = performance.now()
    for (const program of programs) {
      if (this.finished.has(program)) continue
      let ready = true
      try {
        ready = program.isReady ? program.isReady() : true
      } catch {
        ready = true
      }
      // Still linking: the ones started after it are asked about next time.
      if (!ready) break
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
