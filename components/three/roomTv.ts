/**
 * The TV on the basement back wall, left of the HOME GAME sign. A flat set on
 * a wall bracket; its screen is a small canvas repainted a few times a second
 * by `roomTvScreen.ts`, plus a faint glow on the wall. No sound.
 */
import * as THREE from 'three'
import { paintTvFrame, TV_CANVAS } from './roomTvScreen'

/** Centre of the screen, on the back wall (basement wall face is z = -9.45). */
const TV_CENTER = new THREE.Vector3(-2.4, 4.75, -9.45)
const SCREEN_W = 3.6
const SCREEN_H = (SCREEN_W * TV_CANVAS.height) / TV_CANVAS.width
/** Repaints per second. The screen is low-fi on purpose; this keeps it cheap. */
const PAINT_HZ = 8

export type RoomTv = {
  group: THREE.Group
  update: (time: number) => void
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
    keep(new THREE.MeshStandardMaterial({ color: '#0c0c0e', roughness: 0.38, metalness: 0.2 }))
  )
  body.position.z = 0.16
  group.add(body)
  const bracket = new THREE.Mesh(
    keep(new THREE.BoxGeometry(0.5, 0.3, 0.12)),
    keep(new THREE.MeshStandardMaterial({ color: '#1c1c1e', roughness: 0.6, metalness: 0.5 }))
  )
  bracket.position.z = 0.07
  group.add(bracket)
  // A small power light under the bezel.
  const led = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(0.025, 0.012)),
    keep(new THREE.MeshBasicMaterial({ color: '#ff3a2a', toneMapped: false }))
  )
  led.position.set(SCREEN_W / 2 - 0.08, -SCREEN_H / 2 - 0.035, 0.206)
  group.add(led)

  // Screen: unlit, a touch under full white so bloom does not blow it out.
  const screenMaterial = keep(
    new THREE.MeshBasicMaterial({ map: screenTexture, color: new THREE.Color(0.82, 0.82, 0.82), toneMapped: false })
  )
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
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
  )
  const glow = new THREE.Mesh(keep(new THREE.PlaneGeometry(SCREEN_W * 2.1, SCREEN_H * 2.6)), glowMaterial)
  glow.position.z = 0.012
  glow.renderOrder = 1
  group.add(glow)

  for (const mesh of [body, bracket, led, screen, glow]) {
    mesh.castShadow = false
    mesh.receiveShadow = false
  }

  const glowTarget = new THREE.Color('#5a7fd0')
  let lastPaint = -1
  const paint = (time: number) => {
    const info = paintTvFrame(ctx, time)
    screenTexture.needsUpdate = true
    glowTarget.set(info.glow)
  }
  paint(0)
  glowMaterial.color.copy(glowTarget)

  return {
    group,
    update(time: number) {
      if (time - lastPaint < 1 / PAINT_HZ) return
      lastPaint = time
      paint(time)
      // Ease the wall glow toward the screen colour (slow, so cuts do not flash).
      glowMaterial.color.lerp(glowTarget, 0.25)
    },
    dispose() {
      group.removeFromParent()
      for (const item of disposables) item.dispose()
    },
  }
}
