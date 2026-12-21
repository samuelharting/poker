import * as THREE from 'three'
import { gpuCaughtUp, startCompile } from './shaderWarmup'

/**
 * An environment map (PMREM) baked without freezing the page.
 *
 * three's PMREMGenerator links its filter shader and draws with it in the same
 * call: 0.6-1 s blocked per bake on Windows, twice while the room loads (the
 * room's own environment and the jewelry's studio). Here the target texture is
 * handed out at once (materials compile against its size, not its pixels), the
 * filter's programs link in the background, and the bake itself, a few
 * milliseconds, runs on the first poll() after they are done.
 */

/** The parts of PMREMGenerator (three r184) this drives itself; checked by tests/three-warmup.test.ts. */
interface PmremInternals {
  _setSize(size: number): void
  _allocateTargets(): THREE.WebGLRenderTarget
  _blurMaterial: THREE.ShaderMaterial
  _ggxMaterial: THREE.ShaderMaterial
  _equirectMaterial: THREE.ShaderMaterial | null
  _backgroundBox: THREE.Mesh | null
  compileEquirectangularShader(): void
}

interface LinkedProgram { isReady?: () => boolean }

const PROBE_CAMERA = new THREE.PerspectiveCamera()
/** How often the driver is asked whether the links are done (each ask is a round trip). */
const ASK_EVERY_MS = 60

export interface PmremSource {
  /** A little scene to capture (disposed by `done`), or an equirectangular texture. */
  scene?: THREE.Scene
  equirectangular?: THREE.Texture
  /** Blur of a captured scene. */
  sigma?: number
  /** Called once the bake has run (or was abandoned). */
  done?: () => void
}

export class DeferredPmrem {
  readonly target: THREE.WebGLRenderTarget
  baked = false
  private generator: THREE.PMREMGenerator | null
  private readonly materials: THREE.Material[] = []
  private askedAt = Number.NEGATIVE_INFINITY

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly source: PmremSource) {
    this.generator = new THREE.PMREMGenerator(renderer)
    const internals = this.generator as unknown as PmremInternals
    const { scene, equirectangular } = source
    internals._setSize(equirectangular ? (equirectangular.image as { width: number }).width / 4 : 256)
    this.target = internals._allocateTargets()
    if (scene) this.target.depthBuffer = true
    try {
      // Every full-screen filter draws its quad as its own scene, into this kind of buffer.
      const link = (material: THREE.Material, quad: THREE.Mesh = new THREE.Mesh(new THREE.BufferGeometry(), material)) => {
        startCompile(renderer, quad, PROBE_CAMERA, quad as unknown as THREE.Scene, this.target)
        this.materials.push(material)
      }
      link(internals._ggxMaterial)
      if (equirectangular) {
        // (Creates the material; into the target, or it links a canvas variant nobody uses.)
        const previous = renderer.getRenderTarget()
        renderer.setRenderTarget(this.target)
        internals.compileEquirectangularShader()
        renderer.setRenderTarget(previous)
        link(internals._equirectMaterial!)
      } else {
        link(internals._blurMaterial)
      }
      if (scene) {
        // The box it paints the background colour with: made here (as it would itself) so it links too.
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(),
          new THREE.MeshBasicMaterial({ name: 'PMREM.Background', side: THREE.BackSide, depthWrite: false, depthTest: false })
        )
        internals._backgroundBox = box
        link(box.material, box)
        startCompile(renderer, scene, PROBE_CAMERA, scene, this.target)
        scene.traverse(object => {
          const material = (object as THREE.Mesh).material as THREE.Material | undefined
          if (material) this.materials.push(material)
        })
      }
    } catch {
      // The bake links them itself.
    }
  }

  /** Bakes once every program is linked (`force`: now). @returns whether the map is in. */
  poll(now: number, force = false): boolean {
    if (this.baked || !this.generator) return true
    if (!force) {
      if (now - this.askedAt < ASK_EVERY_MS) return false
      this.askedAt = now
      if (!gpuCaughtUp(this.renderer)) return false
      for (const material of this.materials) {
        const program = (this.renderer.properties.get(material) as { currentProgram?: LinkedProgram }).currentProgram
        if (program?.isReady && !program.isReady()) return false
      }
    }
    try {
      if (this.source.equirectangular) {
        this.generator.fromEquirectangular(this.source.equirectangular, this.target)
      } else {
        const internals = this.generator as unknown as PmremInternals
        internals._allocateTargets = () => this.target
        this.generator.fromScene(this.source.scene!, this.source.sigma ?? 0)
      }
    } catch (error) {
      console.warn('An environment map could not be baked.', error)
    }
    this.finish()
    return true
  }

  private finish() {
    this.baked = true
    this.generator?.dispose()
    this.generator = null
    this.source.done?.()
  }

  dispose() {
    if (!this.baked) this.finish()
    this.target.dispose()
  }
}
