/**
 * The landing hero: the game's basement back room, rebuilt from the game's own
 * exported modules (theme, lighting, table, chairs, TV, chips, cards) and shot
 * from a low eye-level seat at the near rail.
 *
 * Nothing here imports DesktopPokerRoom3D (that would pull the whole room into
 * the landing chunk). The basement look comes from applyTableTheme('basement')
 * running against a small shell built here with the names the theme layer
 * looks for, so the walls, floor, felt, rail, bulb, neon and props are the
 * exact ones in the game.
 *
 * Motion: a slow, damped camera parallax toward the pointer (a few centimetres,
 * fixed look-at, never roll or shake), a very slow idle drift, dust and haze in
 * the bulb beam, the TV, and a gentle peek on hovered hole cards. Reduced
 * motion freezes all of it and draws only when something must be redrawn.
 */
import * as THREE from 'three'
import {
  applyEnvironmentLighting,
  applyRenderProfile,
  createPostFx,
  createStageLights,
  FrameBudget,
  FINE_QUALITY_STEPS,
  setKeyShadowQuality,
  type PostFx,
  type RenderQuality,
} from '@/components/three/sceneLighting'
import { applyTableTheme, disposeTableTheme, getThemeBloomScale, setThemeQuality, type ThemeHost } from '@/components/three/themeApply'
import { createStylizedChair, createStylizedTable, FELT_TOP_Y } from '@/components/three/tableArt'
import { TABLE_SEAT_POSITIONS } from '@/components/three/tableWagerLayout'
import { createRoomTv } from '@/components/three/roomTv'
import {
  createBasementAir,
  createLightCone,
  disposeBasementAir,
  disposeLightCone,
  findBulbRig,
  setBasementAirAnchor,
  setThemeAirReplaced,
  updateBasementAir,
} from '@/components/three/sceneEffects'
import { collectTextures, ProgramGate, uploadTextures } from '@/components/three/shaderWarmup'
import { beginDeferredTexturePaint, endDeferredTexturePaint, flushTexturePaints, pendingTexturePaints } from '@/components/three/texturePaintQueue'
import { setPbrWorkerBaker } from '@/components/three/themeTextures'
import { bakePbrInWorker, prewarmPbrWorkers } from '@/components/three/themeTextureWorkerClient'
import { disposeSceneTextures } from '@/components/three/sceneTextures'
import { disposeChipTextures } from '@/components/three/tableChipGeometry'
import { disposeCardTextures } from '@/components/three/cardMeshes'
import { createChipStacks, createHeroCards } from './landingProps'

export interface LandingRuntimeOptions {
  reducedMotion: boolean
  onReady: () => void
}

export interface LandingRuntime {
  setReducedMotion: (reduced: boolean) => void
  dispose: () => void
}

// ---------------------------------------------------------------------------
// Framing

interface Shot {
  position: THREE.Vector3
  lookAt: THREE.Vector3
  fov: number
  /** Fraction of the view width the picture is pushed left (0 = centred). */
  shiftLeft: number
}

/**
 * Wide screens: a low seat just behind the near rail, a longer lens than the
 * game's 60 degrees, with the subject nudged left of the join panel. Phones get
 * a top band (about 52vh) with no shift and a wider lens.
 */
function getShot(width: number, height: number, out: Shot): Shot {
  const aspect = width / Math.max(1, height)
  if (width < 760) {
    out.position.set(-0.2, 2.3, 7.5)
    out.lookAt.set(0.15, 0.7, -1.4)
    out.fov = aspect < 0.95 ? 58 : 50
    out.shiftLeft = 0
  } else {
    out.position.set(-0.7, 2.02, 6.7)
    out.lookAt.set(0.55, 0.78, -1.4)
    out.fov = aspect > 2.1 ? 40 : aspect < 1.35 ? 52 : 46
    out.shiftLeft = aspect >= 1.25 ? 0.075 : 0.04
  }
  return out
}

/** Parallax reach (world units) at full pointer deflection. Small on purpose: the owner gets motion sick. */
const PARALLAX_X = 0.14
const PARALLAX_Y = 0.06
/** Seconds for the camera to close most of the gap to the pointer target. Long = calm. */
const PARALLAX_TAU = 2.2
/** Idle drift: a very slow figure of eight, a couple of centimetres. */
const DRIFT_X = 0.025
const DRIFT_Y = 0.012
const DRIFT_PERIOD = 38

/** Which tier a weak GPU starts on (frame budget can still step it either way). */
function guessStartTier(renderer: THREE.WebGLRenderer): RenderQuality {
  const gl = renderer.getContext()
  let name = ''
  try {
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    if (info) name = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) ?? '')
  } catch {
    // Unknown GPU: start at the top and let the frame budget decide.
  }
  if (/swiftshader|llvmpipe|software|basic render/i.test(name)) return 2
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8
  if (coarse || memory <= 4 || renderer.capabilities.maxTextureSize < 8192) return 1
  return 0
}

function disposeObject(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  root.traverse(object => {
    const mesh = object as THREE.Mesh
    if (mesh.geometry) geometries.add(mesh.geometry)
    const list = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
    list.forEach(material => materials.add(material))
  })
  geometries.forEach(geometry => geometry.dispose())
  materials.forEach(material => {
    for (const value of Object.values(material)) {
      if (value instanceof THREE.Texture) value.dispose()
    }
    material.dispose()
  })
}

/**
 * The room shell the basement theme dresses: floor disc, back wall and two
 * side walls, with the same geometry and names the game's lounge uses, so
 * collectRoomParts finds them and paints the basement slab and paneling on.
 */
function createShell(scene: THREE.Scene) {
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(20, 64),
    new THREE.MeshStandardMaterial({ color: '#3a2a20', roughness: 0.9, metalness: 0 })
  )
  floor.rotation.x = -Math.PI / 2
  floor.position.set(0, -2, 0)
  floor.name = 'lounge-carpet'
  floor.receiveShadow = true
  scene.add(floor)

  const panel = new THREE.MeshStandardMaterial({ color: '#5a3a26', roughness: 0.85, metalness: 0 })
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(32, 14, 0.2), panel)
  backWall.position.set(0, 5, -9.55)
  backWall.name = 'visible-back-wall'
  scene.add(backWall)

  const sidePanel = panel.clone()
  for (const x of [-12.5, 12.5]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.24, 14, 22), sidePanel)
    wall.position.set(x, 5, 0)
    // Unnamed on purpose: collectRoomParts names direct-child boxes of this size 'room-side-wall'.
    scene.add(wall)
  }
}

/** Empty chairs round the table (the hero's seat is the camera). */
function createChairs(scene: THREE.Scene) {
  const group = new THREE.Group()
  group.name = 'landing-chairs'
  const colors = [
    ['#4b1830', '#d9b56d'], ['#1e2c46', '#c79a4d'], ['#14382f', '#e2c77e'], ['#3a2418', '#c79a4d'],
    ['#4b1830', '#e2c77e'], ['#14382f', '#d9b56d'], ['#1e2c46', '#e2c77e'],
  ] as const
  for (let seat = 1; seat <= 7; seat += 1) {
    const position = TABLE_SEAT_POSITIONS[seat as 1 | 2 | 3 | 4 | 5 | 6 | 7]
    const [upholstery, trim] = colors[seat - 1]!
    const chair = createStylizedChair(upholstery, trim)
    // Each chair sits a little pushed back and turned, as if people just got up.
    const turn = Math.sin(seat * 2.3) * 0.12
    chair.group.position.set(position[0], position[1], position[2])
    chair.group.rotation.y = Math.atan2(position[0], position[2]) + turn
    chair.group.traverse(object => {
      const mesh = object as THREE.Mesh
      if (mesh.isMesh) {
        mesh.castShadow = true
        mesh.receiveShadow = true
      }
    })
    group.add(chair.group)
  }
  scene.add(group)
  return group
}

// ---------------------------------------------------------------------------

export function createLandingRuntime(host: HTMLDivElement, options: LandingRuntimeOptions): LandingRuntime {
  let reducedMotion = options.reducedMotion
  let disposed = false

  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;outline:none'
  canvas.setAttribute('aria-hidden', 'true')
  host.appendChild(canvas)

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' })
  renderer.debug.checkShaderErrors = process.env.NODE_ENV !== 'production'
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  // Nothing that casts a shadow moves: draw the shadow maps once (and on tier changes).
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  renderer.setClearColor('#0b0705', 1)

  // Texture bakes go off the main thread (workers) or into small queued jobs,
  // so building the scene never freezes the page.
  const deferLinks = renderer.extensions.has('KHR_parallel_shader_compile')
  beginDeferredTexturePaint()
  setPbrWorkerBaker(bakePbrInWorker)
  prewarmPbrWorkers()

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#0b0705')
  scene.fog = new THREE.FogExp2('#0b0705', 0.02)

  const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 60)
  const shot: Shot = { position: new THREE.Vector3(), lookAt: new THREE.Vector3(), fov: 42, shiftLeft: 0 }
  getShot(1600, 900, shot)
  camera.position.copy(shot.position)
  camera.lookAt(shot.lookAt)

  const environment = applyEnvironmentLighting(renderer, scene, 'basement')
  const lights = createStageLights(scene)
  createShell(scene)
  const table = createStylizedTable()
  scene.add(table.group)
  const chairs = createChairs(scene)
  const roomTv = createRoomTv()
  scene.add(roomTv.group)
  const chips = createChipStacks()
  scene.add(chips.group)
  const heroCards = createHeroCards()
  scene.add(heroCards.group)
  // Static set: only the table, chairs and chips cast (as in the game).
  scene.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    const caster = isInside(object, table.group) || isInside(object, chairs) || object.name.startsWith('landing-chips-')
    if (!caster) mesh.castShadow = false
  })

  const cone = createLightCone(scene, new THREE.Vector3(0, 7.2, -0.35), FELT_TOP_Y, 3.6)
  // The basement air replaces the stock cone (the game parks it on an unused layer).
  cone.mesh.traverse(object => object.layers.set(31))
  const air = createBasementAir(scene)

  let postFx: PostFx | null = null
  try {
    if (!(window as Window & { __landingNoFx?: boolean }).__landingNoFx) postFx = createPostFx(renderer, scene, camera)
  } catch (error) {
    console.warn('Landing post effects unavailable; rendering directly.', error)
  }
  // Size every target before any shader warm-up touches them: a composer target
  // first bound at 1x1 keeps a 1x1 depth attachment (incomplete framebuffer, black frame).
  {
    const w = Math.max(1, Math.round(host.clientWidth || window.innerWidth))
    const h = Math.max(1, Math.round(host.clientHeight || window.innerHeight))
    const pr = Math.min(window.devicePixelRatio || 1, 2)
    renderer.setPixelRatio(pr)
    renderer.setSize(w, h, false)
    postFx?.setSize(w, h, pr)
  }

  const programGate = new ProgramGate(renderer)
  const themeHost: ThemeHost = {
    scene,
    renderer,
    camera,
    lights,
    feltMaterial: table.feltMaterial,
    neonMaterials: [],
    postFx,
    effects: { cone },
    disposed: false,
    theme: null,
    shaders: {
      deferred: deferLinks,
      start: root => {
        try {
          if (postFx) postFx.startCompile(root)
        } catch {
          // Compiles on first draw instead.
        }
      },
      hold: () => {},
    },
  }
  applyTableTheme(themeHost, 'basement', { chill: false })
  applyRenderProfile('basement', renderer, environment, postFx, lights)
  const bulbRig = findBulbRig(themeHost.theme?.build?.group)
  if (bulbRig) setBasementAirAnchor(air, bulbRig.bulb, bulbRig.pivot)

  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy()
  if (table.feltMaterial.map) {
    table.feltMaterial.map.anisotropy = Math.min(16, maxAnisotropy)
    table.feltMaterial.map.needsUpdate = true
  }

  // Start every shader link now; the first frame waits (without blocking) until they finish.
  try {
    if (postFx) postFx.startCompile(scene)
    else renderer.compile(scene, camera)
  } catch {
    // Links on first draw.
  }

  // ---------------------------------------------------------------------------
  // Quality

  let quality: RenderQuality = guessStartTier(renderer)
  const frameBudget = new FrameBudget(0, 3)
  let fine = 0
  let width = 1
  let height = 1
  const resize = () => {
    const w = Math.max(1, Math.round(host.clientWidth || window.innerWidth))
    const h = Math.max(1, Math.round(host.clientHeight || window.innerHeight))
    width = w
    height = h
    const dpr = Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1
    // Cap near 2, and keep the drawn pixel count sane on big screens.
    const tierCap = quality === 0 ? 2 : quality === 1 ? 1.35 : 1
    const areaCap = Math.sqrt(6_000_000 / (w * h))
    const step = FINE_QUALITY_STEPS[quality === 0 ? fine : 0]!
    const pixelRatio = Math.max(0.75, Math.min(dpr, tierCap, areaCap) * step.pixelRatio)
    renderer.setPixelRatio(pixelRatio)
    renderer.setSize(w, h, false)
    const dbg = (window as Window & { __landingDbg?: Record<string, boolean> }).__landingDbg ?? {}
    postFx?.setMultisample(quality === 0 && !dbg.nomsaa ? step.msaa : 0)
    postFx?.setAmbientOcclusionDetail(step.ao)
    postFx?.setSize(w, h, pixelRatio)
    postFx?.setReducedBloom(quality >= 1)
    postFx?.setEffectsEnabled(quality < 2)
    postFx?.setAmbientOcclusion(quality === 0 && !dbg.noao)
    postFx?.setLensEnabled(quality === 0 && !dbg.nolens)
    if (setKeyShadowQuality(lights.key, quality)) renderer.shadowMap.needsUpdate = true
    setThemeQuality(themeHost, quality)
    if (bulbRig) setThemeAirReplaced(bulbRig, quality === 0)

    getShot(w, h, shot)
    camera.aspect = w / h
    camera.fov = shot.fov
    if (shot.shiftLeft > 0 && !dbg.nooffset) camera.setViewOffset(w, h, Math.round(w * shot.shiftLeft), 0, w, h)
    else camera.clearViewOffset()
    camera.updateProjectionMatrix()
    frameBudget.settle(clock(), 2)
    dirty = true
  }

  // ---------------------------------------------------------------------------
  // Pointer: parallax target and card hover. The UI sits over the canvas, so
  // listen on the window and map into the host's rectangle.

  const pointer = new THREE.Vector2(0, 0)
  const pointerNdc = new THREE.Vector2(2, 2)
  let pointerInside = false
  const raycaster = new THREE.Raycaster()
  const handlePointerMove = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return
    const rect = host.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return
    const u = (event.clientX - rect.left) / rect.width
    const v = (event.clientY - rect.top) / rect.height
    pointerInside = u >= 0 && u <= 1 && v >= 0 && v <= 1
    pointer.set(THREE.MathUtils.clamp(u * 2 - 1, -1, 1), THREE.MathUtils.clamp(1 - v * 2, -1, 1))
    pointerNdc.set(u * 2 - 1, 1 - v * 2)
  }
  const handlePointerLeave = () => {
    pointerInside = false
    pointer.set(0, 0)
  }
  window.addEventListener('pointermove', handlePointerMove, { passive: true })
  document.documentElement.addEventListener('pointerleave', handlePointerLeave)

  const updateHover = () => {
    let hovered: (typeof heroCards.cards)[number] | null = null
    if (pointerInside && !reducedMotion) {
      raycaster.setFromCamera(pointerNdc, camera)
      const hit = raycaster.intersectObjects(heroCards.pickables, false)[0]
      hovered = hit ? heroCards.ownerOf.get(hit.object) ?? null : null
    }
    for (const entry of heroCards.cards) entry.hover = entry === hovered
  }

  // ---------------------------------------------------------------------------
  // Loop

  const startedAt = performance.now()
  const clock = () => (performance.now() - startedAt) / 1000
  let dirty = true
  let warm = !deferLinks
  let warmUploads: THREE.Texture[] | null = null
  let readyFrames = 0
  let readyCalled = false
  let frame = 0
  let running = false
  let visible = !document.hidden
  let onScreen = true
  let lastTime = clock()
  const camOffset = new THREE.Vector2(0, 0)
  const camTarget = new THREE.Vector2(0, 0)
  const lookTarget = new THREE.Vector3()
  const focusDir = new THREE.Vector3()
  const airFrame = { time: 0, visible: true, quality: 0, reducedMotion: false, swayX: 0, swayZ: 0, pointScale: 1, boost: 0 }

  const warmUp = (now: number) => {
    if (warm) return true
    const paints = pendingTexturePaints()
    host.dataset.warm = `paints:${paints}`
    if (paints > 0) return false
    const linking = programGate.poll(now)
    host.dataset.warm = `links:${linking}`
    if (warmUploads === null) {
      const textures = new Set<THREE.Texture>()
      collectTextures(scene, textures)
      warmUploads = [...textures]
    }
    const uploading = uploadTextures(renderer, warmUploads, 6)
    if (linking > 0 || uploading > 0) return false
    warm = true
    try {
      postFx?.precompile(false)
    } catch {
      // AO programs link on first draw.
    }
    return true
  }

  const renderFrame = (time: number, delta: number) => {
    // Camera: damped pointer parallax plus a barely-there idle drift. Fixed look-at, no roll.
    if (reducedMotion) {
      camOffset.set(0, 0)
    } else {
      camTarget.set(pointer.x * PARALLAX_X, pointer.y * PARALLAX_Y)
      const phase = (time / DRIFT_PERIOD) * Math.PI * 2
      camTarget.x += Math.sin(phase) * DRIFT_X
      camTarget.y += Math.sin(phase * 2) * DRIFT_Y
      camOffset.lerp(camTarget, 1 - Math.exp(-delta / PARALLAX_TAU))
    }
    camera.position.set(shot.position.x + camOffset.x, shot.position.y + camOffset.y, shot.position.z)
    lookTarget.copy(shot.lookAt)
    camera.lookAt(lookTarget)
    camera.updateMatrixWorld()

    updateHover()
    heroCards.update(reducedMotion ? 10 : delta)
    if (!reducedMotion) roomTv.update(time)

    airFrame.time = time
    airFrame.quality = quality
    airFrame.visible = quality < 2
    airFrame.reducedMotion = reducedMotion
    airFrame.pointScale = renderer.getPixelRatio() * height / 1080
    updateBasementAir(air, airFrame)

    if (postFx && quality < 2) {
      // Soft background: only what lies beyond the far chairs blurs.
      camera.getWorldDirection(focusDir)
      const far = focusDir.dot(new THREE.Vector3(0, 0.5, -4.4).sub(camera.position)) + 1.4
      const dbgF = (window as Window & { __landingDbg?: Record<string, boolean> }).__landingDbg ?? {}
      postFx.setFocusPull(quality === 0 && !dbgF.nofocus ? 1 : 0, reducedMotion ? 10 : delta, far)
      postFx.bloom.strength = 0.42 * getThemeBloomScale(themeHost)
      postFx.composer.render(delta)
    } else if (postFx) {
      postFx.composer.render(delta)
    } else {
      renderer.render(scene, camera)
    }
  }

  const tick = () => {
    if (disposed || !running) return
    frame = requestAnimationFrame(tick)
    const now = performance.now()
    const time = clock()
    const frameSeconds = time - lastTime
    lastTime = time
    if (!warmUp(now)) return
    if (pendingTexturePaints() > 0) flushTexturePaints()

    // Reduced motion: nothing moves, so draw only when something changed.
    if (reducedMotion && !dirty && readyCalled) return
    dirty = false

    const delta = Math.min(0.05, Math.max(0.001, frameSeconds))
    try {
      renderFrame(time, delta)
    } catch (error) {
      console.error('Landing scene frame failed.', error)
    }

    if (!readyCalled) {
      readyFrames += 1
      // Two real frames on screen (the shadow pass and the full chain have both run).
      if (readyFrames >= 2) {
        readyCalled = true
        host.dataset.sceneReady = 'true'
        frameBudget.settle(time, 2)
        try {
          options.onReady()
        } catch {
          // The page's handler must not break the scene.
        }
      }
      return
    }

    if (!reducedMotion) {
      const next = frameBudget.push(frameSeconds, time)
      if (next !== null || frameBudget.fine !== fine) {
        if (next !== null) quality = next
        fine = frameBudget.fine
        resize()
      }
    }
    host.dataset.quality = `${quality}.${fine}`
  }

  const updateRunning = () => {
    const should = !disposed && visible && onScreen
    if (should === running) return
    running = should
    if (running) {
      lastTime = clock()
      frameBudget.settle(lastTime, 2)
      dirty = true
      frame = requestAnimationFrame(tick)
    } else {
      cancelAnimationFrame(frame)
    }
  }

  const handleVisibility = () => {
    visible = !document.hidden
    updateRunning()
  }
  document.addEventListener('visibilitychange', handleVisibility)
  const intersection = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(entries => {
        onScreen = entries.some(entry => entry.isIntersecting)
        updateRunning()
      })
    : null
  intersection?.observe(host)
  const resizeObserver = new ResizeObserver(() => resize())
  resizeObserver.observe(host)

  const handleContextLost = (event: Event) => {
    event.preventDefault()
    running = false
    cancelAnimationFrame(frame)
  }
  canvas.addEventListener('webglcontextlost', handleContextLost)

  resize()
  updateRunning()

  return {
    setReducedMotion(reduced) {
      if (reduced === reducedMotion) return
      reducedMotion = reduced
      dirty = true
    },
    dispose() {
      if (disposed) return
      disposed = true
      running = false
      cancelAnimationFrame(frame)
      themeHost.disposed = true
      window.removeEventListener('pointermove', handlePointerMove)
      document.documentElement.removeEventListener('pointerleave', handlePointerLeave)
      document.removeEventListener('visibilitychange', handleVisibility)
      canvas.removeEventListener('webglcontextlost', handleContextLost)
      intersection?.disconnect()
      resizeObserver.disconnect()
      roomTv.dispose()
      chips.dispose()
      heroCards.dispose()
      disposeLightCone(cone)
      disposeBasementAir(air)
      postFx?.dispose()
      environment.dispose()
      disposeTableTheme(themeHost)
      disposeObject(scene)
      disposeSceneTextures()
      disposeChipTextures()
      disposeCardTextures()
      setPbrWorkerBaker(null)
      endDeferredTexturePaint()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}

function isInside(object: THREE.Object3D, root: THREE.Object3D) {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) if (node === root) return true
  return false
}
