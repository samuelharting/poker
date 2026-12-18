import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { STATIC_BACKDROP_LAYER, StaticBackdrop, staticBackdropWanted } from '@/components/three/staticBackdrop'

function fakeRenderer() {
  let target: THREE.WebGLRenderTarget | null = null
  const masks: number[] = []
  const renderer = {
    autoClear: true,
    toneMappingExposure: 1,
    shadowMap: { needsUpdate: true, autoUpdate: false },
    getRenderTarget: () => target,
    setRenderTarget: (next: THREE.WebGLRenderTarget | null) => { target = next },
    clear: vi.fn(),
    render: vi.fn((_scene: THREE.Scene, camera: THREE.Camera) => {
      masks.push(camera.layers.mask)
      // A capture must never refresh the shadow maps.
      expect(renderer.shadowMap.needsUpdate).toBe(false)
    }),
  }
  return { renderer, masks }
}

function room() {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(50, 1.6, 0.1, 60)
  camera.position.set(0, 2, 6)
  camera.lookAt(0, 0.5, -1)
  scene.add(camera)
  const key = new THREE.SpotLight('#fff', 80, 30, 0.4, 1, 1.6)
  key.position.set(0, 11, 0)
  key.target.position.set(0, 0, 0)
  key.castShadow = true
  scene.add(key, key.target)
  const root = new THREE.Group()
  root.userData.staticBackdrop = true
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial())
  wall.position.set(0, 4, -12)
  wall.receiveShadow = true
  const caster = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
  caster.castShadow = true
  const glass = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ transparent: true }))
  // Under the key light: shadows of moving things land here, so it must stay live.
  const felt = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshStandardMaterial())
  felt.receiveShadow = true
  const optOut = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
  optOut.position.set(5, 1, -10)
  optOut.userData.staticBackdrop = false
  root.add(wall, caster, glass, felt, optOut)
  scene.add(root)
  const live = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
  scene.add(live)
  scene.updateMatrixWorld(true)
  const target = new THREE.WebGLRenderTarget(64, 32, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(64, 32) })
  return { scene, camera, wall, caster, glass, felt, optOut, live, target, key }
}

describe('static backdrop', () => {
  it('caches only opaque, shadow-safe meshes under a tagged root', () => {
    const { renderer } = fakeRenderer()
    const { scene, camera, wall, target } = room()
    const backdrop = new StaticBackdrop(renderer as unknown as THREE.WebGLRenderer, scene, camera)
    backdrop.prepare(true, target)
    expect(backdrop.stats.cached).toBe(1)
    expect(wall.layers.isEnabled(STATIC_BACKDROP_LAYER)).toBe(true)
  })

  it('captures once the frame holds, then reuses it while nothing changes', () => {
    const { renderer, masks } = fakeRenderer()
    const { scene, camera, wall, target } = room()
    const backdrop = new StaticBackdrop(renderer as unknown as THREE.WebGLRenderer, scene, camera)
    expect(backdrop.prepare(true, target)).toBe(false)
    backdrop.finish()
    // Second identical frame: capture with only the static layer, then use it.
    expect(backdrop.prepare(true, target)).toBe(true)
    expect(renderer.render).toHaveBeenCalledTimes(1)
    expect(masks[0]).toBe(1 << STATIC_BACKDROP_LAYER)
    expect(camera.layers.mask).toBe(1)
    expect(renderer.shadowMap.needsUpdate).toBe(true)
    expect(wall.visible).toBe(false)
    backdrop.finish()
    expect(wall.visible).toBe(true)
    expect(backdrop.prepare(true, target)).toBe(true)
    expect(renderer.render).toHaveBeenCalledTimes(1)
    backdrop.finish()
    expect(backdrop.stats.hits).toBe(1)
    expect(backdrop.stats.captures).toBe(1)
  })

  it('draws the full scene on any camera change, and re-captures once it holds again', () => {
    const { renderer } = fakeRenderer()
    const { scene, camera, target } = room()
    const backdrop = new StaticBackdrop(renderer as unknown as THREE.WebGLRenderer, scene, camera)
    backdrop.prepare(true, target)
    backdrop.prepare(true, target)
    camera.rotateY(1e-5)
    expect(backdrop.prepare(true, target)).toBe(false)
    expect(backdrop.prepare(true, target)).toBe(true)
    expect(renderer.render).toHaveBeenCalledTimes(2)
    backdrop.finish()
  })

  it('re-captures when a cached mesh changes once, and lets a mesh that keeps changing go live', () => {
    const { renderer } = fakeRenderer()
    const { scene, camera, wall, target } = room()
    const backdrop = new StaticBackdrop(renderer as unknown as THREE.WebGLRenderer, scene, camera)
    backdrop.prepare(true, target)
    backdrop.prepare(true, target)
    backdrop.finish()
    // A one-off change (a chalkboard redraw): miss, then a fresh capture.
    ;(wall.material as THREE.MeshStandardMaterial).color.set('#123456')
    expect(backdrop.prepare(true, target)).toBe(false)
    expect(backdrop.prepare(true, target)).toBe(true)
    backdrop.finish()
    // Changing every frame (a flicker loop): demoted after a few frames.
    for (let frame = 0; frame < 4; frame += 1) {
      ;(wall.material as THREE.MeshStandardMaterial).emissiveIntensity = 1 + frame * 0.1
      backdrop.prepare(true, target)
      backdrop.finish()
    }
    expect(backdrop.stats.cached).toBe(0)
    expect(wall.visible).toBe(true)
  })

  it('tolerates a few millimetres of light sway but not a real light change', () => {
    const { renderer } = fakeRenderer()
    const { scene, camera, key, target } = room()
    const backdrop = new StaticBackdrop(renderer as unknown as THREE.WebGLRenderer, scene, camera)
    backdrop.prepare(true, target)
    backdrop.prepare(true, target)
    backdrop.finish()
    key.position.x += 0.004
    expect(backdrop.prepare(true, target)).toBe(true)
    backdrop.finish()
    key.intensity = 10
    expect(backdrop.prepare(true, target)).toBe(false)
  })

  it('switches off cleanly and follows the kill switch', () => {
    const { renderer } = fakeRenderer()
    const { scene, camera, wall, target } = room()
    const backdrop = new StaticBackdrop(renderer as unknown as THREE.WebGLRenderer, scene, camera)
    backdrop.prepare(true, target)
    backdrop.prepare(true, target)
    expect(backdrop.prepare(false, target)).toBe(false)
    expect(wall.visible).toBe(true)
    // Off by default (no measured win yet); the flag turns it on or off at once.
    expect(staticBackdropWanted(3, undefined)).toBe(false)
    expect(staticBackdropWanted(1, undefined)).toBe(false)
    expect(staticBackdropWanted(3, true)).toBe(true)
    expect(staticBackdropWanted(3, false)).toBe(false)
    expect(staticBackdropWanted(1, true)).toBe(true)
    backdrop.dispose()
    expect(scene.getObjectByName('static-backdrop-composite')).toBeUndefined()
  })
})
