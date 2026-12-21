/**
 * The TV on the basement back wall, right of the bulb (the HOME GAME sign is on
 * its left). A flat set on
 * a wall bracket; its screen is a small canvas repainted a few times a second
 * by `roomTvScreen.ts`, plus a faint glow on the wall. No sound.
 */
import * as THREE from 'three'
import { markFarDetail } from './drawBudget'
import { paintTvFrame, TV_CANVAS } from './roomTvScreen'

/** A random point in the schedule per page load, so each visit opens on different stories. */
const startOffset = Math.random() * 100_000

/**
 * Centre of the screen, on the back wall (basement wall face is z = -9.45).
 * Seated layout: the bottom edge (y 4.23) clears the opponents' name plates at
 * every aspect, and at x 3 it stays clear of the top-left HUD bar even in a
 * 1280 or 1366 wide window (at x -4.8 that bar covered the top of the set).
 */
const TV_CENTER = new THREE.Vector3(3.0, 5.25, -9.45)
const SCREEN_W = 3.6
const SCREEN_H = (SCREEN_W * TV_CANVAS.height) / TV_CANVAS.width
/** Repaints per second. The screen is low-fi on purpose; this keeps it cheap. */
const PAINT_HZ = 8
/** How fast the wall glow follows the screen's colour (per second): eased every frame, so a cut never steps. */
export const TV_GLOW_RATE = 2.3
const GLOW_OPACITY = 0.16

export type RoomTv = {
  group: THREE.Group
  /** Per frame. `glowGain` scales the wall glow (roomLife.ts dims it in an all-in hush). */
  update: (time: number, glowGain?: number) => void
  dispose: () => void
}

function glowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')!
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 64)
  g.addColorStop(0, 'rgba(255,255,255,0.9)')
  g.addColorStop(0.45, 'rgba(255,255,255,0.35)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

/**
 * Soft shadow of the set on the wall behind it (the bare bulb is above and in
 * front, so it falls mostly downward). Black, with the shadow's shape in alpha.
 */
function wallShadowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 96
  const ctx = canvas.getContext('2d')!
  // Draw the rectangle far off-canvas and keep only its blurred shadow.
  ctx.shadowColor = 'rgba(0,0,0,0.62)'
  ctx.shadowBlur = 16
  ctx.shadowOffsetX = 1000
  ctx.fillStyle = '#000'
  // The core matches the set's outline on the plane below (1.4 x 1.5 the set's size).
  ctx.fillRect(18.5 - 1000, 16, 91, 64)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export function createRoomTv(): RoomTv {
  const group = new THREE.Group()
  group.name = 'room-tv'
  group.position.copy(TV_CENTER)

  const canvas = document.createElement('canvas')
  canvas.width = TV_CANVAS.width
  canvas.height = TV_CANVAS.height
  const ctx = canvas.getContext('2d')!
  const screenTexture = new THREE.CanvasTexture(canvas)
  screenTexture.colorSpace = THREE.SRGBColorSpace
  screenTexture.generateMipmaps = false
  screenTexture.minFilter = THREE.LinearFilter

  const disposables: { dispose: () => void }[] = [screenTexture]
  const keep = <T extends { dispose: () => void }>(item: T) => (disposables.push(item), item)

  // Body: a slim black set standing a little off the wall on a bracket.
  const body = new THREE.Mesh(
    keep(new THREE.BoxGeometry(SCREEN_W + 0.12, SCREEN_H + 0.12, 0.09)),
    // Gloss black plastic: tight enough to pick up the room's reflections along the bezel.
    keep(new THREE.MeshStandardMaterial({ color: '#0b0b0d', roughness: 0.24, metalness: 0.15, envMapIntensity: 1.2 }))
  )
  body.position.z = 0.16
  group.add(body)
  const bracket = new THREE.Mesh(
    keep(new THREE.BoxGeometry(0.5, 0.3, 0.12)),
    keep(new THREE.MeshStandardMaterial({ color: '#1c1c1e', roughness: 0.6, metalness: 0.5 }))
  )
  bracket.position.z = 0.07
  group.add(bracket)
  // Low tiers: the bracket (behind the set) and the power light are far detail (see drawBudget).
  markFarDetail(bracket)
  // A small power light under the bezel.
  const led = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(0.025, 0.012)),
    keep(new THREE.MeshBasicMaterial({ color: '#ff3a2a', toneMapped: false }))
  )
  led.position.set(SCREEN_W / 2 - 0.08, -SCREEN_H / 2 - 0.035, 0.206)
  group.add(led)
  markFarDetail(led)

  // Screen: unlit, a touch under full white so bloom does not blow it out.
  const screenMaterial = keep(
    new THREE.MeshBasicMaterial({ map: screenTexture, color: new THREE.Color(0.82, 0.82, 0.82), toneMapped: false })
  )
  // A real panel behind glass, not a sticker: the backlight falls off a little into
  // the corners, and the bare bulb (in front of the wall, right of the set and a bit
  // lower, seen from the table) leaves a soft warm glare bleeding in at the lower
  // right corner plus a faint sheen across the glass.
  screenMaterial.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      /* glsl */ `#include <map_fragment>
      #ifdef USE_MAP
      {
        vec2 tvUv = vMapUv;
        float tvEdge = length((tvUv - 0.5) * vec2(1.0, 1.2));
        diffuseColor.rgb *= 1.0 - 0.2 * smoothstep(0.32, 0.72, tvEdge);
        vec2 tvGlare = (tvUv - vec2(1.1, 0.06)) * vec2(2.6, 3.4);
        float tvSheen = exp(-pow((tvUv.x * 0.7 - tvUv.y * 0.71 - 0.08) * 5.0, 2.0));
        diffuseColor.rgb += vec3(1.0, 0.84, 0.64) * (0.16 * exp(-dot(tvGlare, tvGlare)) + 0.025 * tvSheen);
      }
      #endif`
    )
  }
  screenMaterial.customProgramCacheKey = () => 'room-tv-glass-v1'
  const screen = new THREE.Mesh(keep(new THREE.PlaneGeometry(SCREEN_W, SCREEN_H)), screenMaterial)
  screen.name = 'room-tv-screen'
  screen.position.z = 0.206
  group.add(screen)

  // Faint glow on the wall around the set, tinted by what is on screen.
  const glowMaterial = keep(
    new THREE.MeshBasicMaterial({
      map: keep(glowTexture()),
      color: '#5a7fd0',
      transparent: true,
      opacity: GLOW_OPACITY,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
  )
  const glow = new THREE.Mesh(keep(new THREE.PlaneGeometry(SCREEN_W * 2.1, SCREEN_H * 2.6)), glowMaterial)
  glow.position.z = 0.012
  glow.renderOrder = 1
  group.add(glow)

  // Its own small draw so it follows the set (the landing hangs the TV elsewhere).
  // Same program as the glow above: a mapped, unlit, blended plane.
  const shadow = new THREE.Mesh(
    keep(new THREE.PlaneGeometry((SCREEN_W + 0.12) * 1.4, (SCREEN_H + 0.12) * 1.5)),
    keep(new THREE.MeshBasicMaterial({ map: keep(wallShadowTexture()), color: '#000000', transparent: true, depthWrite: false, toneMapped: false }))
  )
  shadow.name = 'room-tv-wall-shadow'
  shadow.position.set(-0.06, -0.16, 0.008)
  shadow.renderOrder = 1
  group.add(shadow)

  for (const mesh of [body, bracket, led, screen, glow, shadow]) {
    mesh.castShadow = false
    mesh.receiveShadow = false
  }

  const glowTarget = new THREE.Color('#5a7fd0')
  let lastPaint = -1
  let lastTime = Number.NaN
  const paint = (time: number) => {
    const info = paintTvFrame(ctx, time + startOffset)
    screenTexture.needsUpdate = true
    glowTarget.set(info.glow)
  }
  paint(0)
  glowMaterial.color.copy(glowTarget)

  return {
    group,
    update(time: number, glowGain = 1) {
      const dt = Number.isFinite(lastTime) ? Math.min(0.25, Math.max(0, time - lastTime)) : 0
      lastTime = time
      if (time - lastPaint >= 1 / PAINT_HZ) {
        lastPaint = time
        paint(time)
      }
      // Ease the wall glow toward the screen colour every frame (slow, so cuts do not flash or step).
      if (dt > 0) glowMaterial.color.lerp(glowTarget, 1 - Math.exp(-dt * TV_GLOW_RATE))
      glowMaterial.opacity = GLOW_OPACITY * (Number.isFinite(glowGain) ? Math.max(0, glowGain) : 1)
    },
    dispose() {
      group.removeFromParent()
      for (const item of disposables) item.dispose()
    },
  }
}
