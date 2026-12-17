/**
 * The game's wall TV on the landing, flipping channels now and then.
 *
 * The set and its screen are the game's own (roomTv.ts, unchanged). It is
 * driven by a virtual clock: the TV's schedule picks the news (with its
 * headline order) or the screensaver from the time it is given, so a channel
 * flip is a forward jump of that clock, hidden behind a short burst of static.
 * Each channel holds 8 to 20 s. Reduced motion: one still frame, no flips.
 */
import * as THREE from 'three'
import { createRoomTv } from '@/components/three/roomTv'
import { TV_SCHEDULE } from '@/lib/tvNews'

const HOLD_MIN = 8
const HOLD_MAX = 20
/** The channel-change blip: static, then the new channel. */
const BLIP_SECONDS = 0.3
/** Matches roomTv.ts (screen 3.6 wide at 16:9, 0.206 in front of the set's origin). */
const SCREEN_W = 3.6
const SCREEN_H = (SCREEN_W * 270) / 480

function staticTexture() {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (context) {
    const image = context.createImageData(size, size)
    for (let index = 0; index < size * size; index += 1) {
      // Horizontal smear: TV snow runs in short streaks along the scanlines.
      const v = Math.random() < 0.5 && index % size > 0 ? image.data[(index - 1) * 4]! : Math.floor(Math.random() * 230)
      image.data[index * 4] = v
      image.data[index * 4 + 1] = v
      image.data[index * 4 + 2] = v
      image.data[index * 4 + 3] = 255
    }
    context.putImageData(image, 0, 0)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.NearestFilter
  texture.repeat.set(1.6, 0.9)
  return texture
}

export interface LandingTv {
  group: THREE.Group
  /** Advances the set. @returns true when the screen changed this frame. */
  update: (time: number, reducedMotion: boolean) => boolean
  dispose: () => void
}

export function createLandingTv(center: THREE.Vector3): LandingTv {
  const tv = createRoomTv()
  tv.group.position.copy(center)

  const noise = staticTexture()
  const blipMaterial = new THREE.MeshBasicMaterial({ map: noise, color: new THREE.Color(0.78, 0.78, 0.78), toneMapped: false })
  const blipGeometry = new THREE.PlaneGeometry(SCREEN_W, SCREEN_H)
  const blip = new THREE.Mesh(blipGeometry, blipMaterial)
  blip.name = 'landing-tv-static'
  blip.position.z = 0.208
  blip.visible = false
  tv.group.add(blip)

  const cycle = TV_SCHEDULE.newsSeconds + TV_SCHEDULE.screensaverSeconds
  // Start a little way into the news (past the channel ident), at a random story.
  let offset = 3 + Math.random() * (TV_SCHEDULE.newsSeconds - 20)
  let lastTime: number | null = null
  let nextFlip = 0
  let blipUntil = -1
  let stillPainted = false
  const hold = () => HOLD_MIN + Math.random() * (HOLD_MAX - HOLD_MIN)

  return {
    group: tv.group,
    update(time, reducedMotion) {
      if (reducedMotion) {
        blip.visible = false
        if (stillPainted) return false
        stillPainted = true
        tv.update(offset)
        return true
      }
      stillPainted = false
      if (lastTime === null) {
        lastTime = time
        nextFlip = time + hold()
      }
      lastTime = time
      if (time >= nextFlip) {
        nextFlip = time + BLIP_SECONDS + hold()
        blipUntil = time + BLIP_SECONDS
        // Always forward (the set repaints only when its clock moves on): a new story or the screensaver.
        offset += 20 + Math.random() * (cycle - 40)
      }
      const blipping = time < blipUntil
      if (blipping) noise.offset.set(Math.random(), Math.random())
      blip.visible = blipping
      // The virtual clock keeps running through the blip, so the new channel is live when the static clears.
      tv.update(time + offset)
      return true
    },
    dispose() {
      tv.dispose()
      noise.dispose()
      blipGeometry.dispose()
      blipMaterial.dispose()
    },
  }
}
