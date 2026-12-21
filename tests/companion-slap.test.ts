import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { parseGltf } from '@/components/three/gltfLoader'
import { attachCompanionBody, createCompanion, getCompanionSlap, getEntranceDuration, SLAP_SOUND_LEAD, updateCompanion, type CompanionState } from '@/components/three/companion3D'
import { createCompanionBody, getCompanionBodyAnchor, prepareCompanionBodyTemplate, type CompanionBodyTemplate } from '@/components/three/companionRig'
import { createSlapState, isSlapFree, SLAP, slapSwing, stepSlap } from '@/components/three/companionSlap'
import { createHandTarget } from '@/components/three/avatarHands'
import { applyHeroSlap } from '@/components/three/firstPersonSlap'
import { applySlapPose } from '@/components/three/avatarSlap'
import { DESKTOP_CAMERA_FRAMING } from '@/components/three/cameraFraming'
import { TABLE_SEAT_POSITIONS } from '@/components/three/tableWagerLayout'
import { SOUND_BOARD_FLIP_END } from '@/lib/audio/tableSoundSynth'
import { resetTableSoundBus, subscribeTableSound } from '@/lib/audio/tableSoundBus'

const GLB = path.resolve(__dirname, '../public/models/avatars/rocketbox/lady-luck.glb')
let template: CompanionBodyTemplate
beforeAll(async () => {
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('document', { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  const buffer = readFileSync(GLB)
  template = prepareCompanionBodyTemplate((await parseGltf(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))).scene, GLB)
}, 30_000)
afterAll(() => { vi.unstubAllGlobals() })
afterEach(() => { resetTableSoundBus() })

const FREE = { isActing: false, isPeeking: false, passedOut: false, handsBusy: false, cardsMoving: false }

function visit(options: { hero?: boolean; seat?: 0 | 2 | 4 | 6; reducedMotion?: boolean; free?: (elapsed: number) => boolean } = {}) {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(DESKTOP_CAMERA_FRAMING.fov, 1.6, 0.1, 60)
  camera.position.set(...DESKTOP_CAMERA_FRAMING.position)
  camera.lookAt(new THREE.Vector3(...DESKTOP_CAMERA_FRAMING.lookAt))
  camera.updateMatrixWorld()
  const seat = new THREE.Group()
  const [x, y, z] = TABLE_SEAT_POSITIONS[options.hero ? 0 : options.seat ?? 4]
  seat.position.set(x, y, z)
  seat.rotation.y = Math.atan2(x, z)
  scene.add(seat)
  const runtime = createCompanion(scene)
  const body = createCompanionBody(template)
  attachCompanionBody(runtime, body)
  const state: CompanionState = { id: 'll-1', ownerId: 'bob', reason: 'streak', streak: 2, mood: 'arrive', since: 1, muted: false }
  let time = 0
  const run = (seconds: number, each?: (elapsed: number) => void) => {
    for (let frame = 0; frame < Math.round(seconds * 60); frame += 1) {
      time += 1 / 60
      const elapsed = runtime.anim.phase === 'entering' ? time - runtime.anim.phaseStart : time
      updateCompanion(runtime, {
        time, delta: 1 / 60, reducedMotion: Boolean(options.reducedMotion), state, ownerSeat: seat, ownerIsHero: Boolean(options.hero), camera,
        slapFree: options.free ? options.free(elapsed) : true,
      })
      each?.(time)
    }
  }
  return { runtime, body, seat, camera, run }
}

describe('the slap: when it happens', () => {
  it('needs a player who is off turn with free hands and still cards', () => {
    expect(isSlapFree(FREE)).toBe(true)
    for (const key of Object.keys(FREE) as (keyof typeof FREE)[]) expect(isSlapFree({ ...FREE, [key]: true }), key).toBe(false)
  })

  it('is settled once, shortly before contact, and only then', () => {
    const slap = createSlapState()
    expect(stepSlap(slap, SLAP.contact - 1, true, true)).toBeNull()
    expect(slap.on).toBeNull()
    stepSlap(slap, SLAP.contact - SLAP.decide + 0.01, false, true)
    expect(slap.on).toBe(false)
    // Free again a moment later: too late for this visit.
    expect(stepSlap(slap, SLAP.contact, true, true)).toBeNull()
    expect(slap.active).toBe(false)
  })

  it('is called off when his turn comes on the way: the hand goes home, she never hops', () => {
    const slap = createSlapState()
    stepSlap(slap, SLAP.contact - 0.69, true, true)
    stepSlap(slap, SLAP.contact - 0.2, true, true)
    expect(slap.cue.weight).toBeGreaterThan(0.9)
    stepSlap(slap, SLAP.contact - 0.18, false, true)
    expect(stepSlap(slap, SLAP.contact + 0.02, true, true)).toBeNull()
    stepSlap(slap, SLAP.contact + 0.1, true, true)
    expect(slap.active).toBe(false)
  })

  it('comes round from the side, touches her for one to three frames, and goes on through', () => {
    const at = (since: number) => ({ ...slapSwing(since, { back: 0, out: 0, up: 0, turn: 0 }) })
    const off = (since: number) => { const swing = at(since); return Math.hypot(swing.back, swing.out, swing.up) }
    let touching = 0
    for (let frame = -40; frame <= 40; frame += 1) if (off(frame / 60) < 0.02) touching += 1
    expect(touching).toBeGreaterThanOrEqual(1)
    expect(touching).toBeLessThanOrEqual(3)
    // Wound up out to his side and off her; past the far side and off her straight after.
    expect(at(-0.2).out).toBeGreaterThan(0.5)
    expect(at(-0.2).back).toBeGreaterThan(0.25)
    expect(at(0.15).out).toBeLessThan(-0.3)
    expect(at(0.15).back).toBeGreaterThan(0.18)
    expect(at(-0.2).turn).toBeLessThan(-0.9)
    expect(at(0.22).turn).toBeGreaterThan(0.9)
    // Still speeding up as it lands, and no jump anywhere.
    expect(off(-0.03) - off(-0.0135)).toBeGreaterThan(off(-0.16) - off(-0.1435))
    for (let t = -0.62; t < 0.6; t += 1 / 60) expect(Math.abs(off(t + 1 / 60) - off(t))).toBeLessThan(0.22)
  })
})

describe('the slap: on her real body', () => {
  it('lands as her back is to him, within his reach, and she hops and carries on', () => {
    for (const options of [{ seat: 4 }, { seat: 2 }, { seat: 6 }, { hero: true }] as const) {
      const her = visit(options)
      const sounds: number[] = []
      subscribeTableSound(kind => { if (kind === 'card_board') sounds.push(her.runtime.anim.time - her.runtime.anim.phaseStart) })
      let landed = false
      let highest = 0
      let floor = Infinity
      her.run(getEntranceDuration(false) + 0.5, () => {
        const cue = getCompanionSlap(her.runtime)
        const hips = her.body.bones.get('Bip01_Pelvis')!.getWorldPosition(new THREE.Vector3())
        const toes = Math.min(...her.body.toes.map(toe => toe.getWorldPosition(new THREE.Vector3()).y)) - her.runtime.group.position.y
        if (cue && cue.since >= 0 && !landed) {
          landed = true
          const placement = her.runtime.anim.placement!
          // Her back is to the way the hand comes from, and the spot is an arm's length off.
          const facing = her.runtime.group.rotation.y
          expect(new THREE.Vector3(Math.sin(facing), 0, Math.cos(facing)).dot(cue.push)).toBeGreaterThan(0.95)
          expect(cue.point.distanceTo(placement.slapShoulder)).toBeLessThan(options.hero ? 2.15 : 0.95)
          expect(cue.weight).toBeGreaterThan(0.95)
          floor = hips.y
        }
        if (cue && cue.since > 0 && cue.since < 0.5) highest = Math.max(highest, toes)
      })
      expect(landed).toBe(true)
      expect(floor).toBeLessThan(Infinity)
      // A small hop: both feet leave the floor, no more than a few centimetres.
      expect(highest).toBeGreaterThan(0.02)
      expect(highest).toBeLessThan(0.16)
      expect(sounds).toHaveLength(1)
      expect(SLAP.contact - sounds[0]!).toBeGreaterThan(0.05)
      expect(SLAP.contact - sounds[0]!).toBeLessThan(0.13)
      // And on she goes.
      expect(her.runtime.anim.phase).toBe('present')
      expect(getCompanionSlap(her.runtime)).toBeNull()
    }
  })

  it('does not happen with reduced motion, on his turn, or with busy hands: no sound either', () => {
    for (const options of [{ reducedMotion: true }, { free: () => false }] as const) {
      const her = visit(options)
      let sounds = 0
      let seen = false
      subscribeTableSound(() => { sounds += 1 })
      her.run(getEntranceDuration(false) + 0.5, () => { if (getCompanionSlap(her.runtime)) seen = true })
      expect(seen).toBe(false)
      expect(sounds).toBe(0)
    }
  })

  it('sounds on the contact frame (the snap sits that far into the cue)', () => {
    expect(SLAP_SOUND_LEAD).toBeCloseTo(0.1 * SOUND_BOARD_FLIP_END)
  })

  it('sits on the back of her hip, one on each side', () => {
    const her = visit()
    her.run(0.5)
    const left = getCompanionBodyAnchor(her.body, 'seatLeft', new THREE.Vector3())
    const right = getCompanionBodyAnchor(her.body, 'seatRight', new THREE.Vector3())
    const between = left.distanceTo(right) / her.body.scene.matrixWorld.getMaxScaleOnAxis()
    expect(between).toBeGreaterThan(0.13)
    expect(between).toBeLessThan(0.2)
  })

  it("leaves the hero's hands alone when she visits someone else", () => {
    const camera = new THREE.PerspectiveCamera(60, 1.6, 0.1, 60)
    const hand = new THREE.Mesh()
    const hands = { root: { visible: true }, right: hand, left: hand, shadows: [], casts: [] } as unknown as Parameters<typeof applyHeroSlap>[0]
    const cue = { since: 0, weight: 1, point: new THREE.Vector3(0, 0, -1), push: new THREE.Vector3(0, 0, -1), side: 1 as const, ownerId: 'bob', hero: false }
    applyHeroSlap(hands, cue, camera)
    expect(hand.position.length()).toBe(0)
    applyHeroSlap(hands, { ...cue, hero: true }, camera)
    expect(hand.position.z).toBeLessThan(-0.7)
  })

  it('moves only the arm on her side of the player she visits, and only by the cue', () => {
    const pose = () => ({
      handR: [0.3, 0.9, -0.5], handL: [-0.3, 0.9, -0.5], frameR: [0, 0, 0, 0], frameL: [0, 0, 0, 0], fingerCurlR: 0.4, fingerCurlL: 0.4,
      handShapeR: createHandTarget(), handShapeL: createHandTarget(),
      bones: { Chest: [0, 0, 0], Torso: [0, 0, 0], Neck: [0, 0, 0], Head: [0, 0, 0] }, cardLift: 0, cardCorner: 0,
    }) as unknown as Parameters<typeof applySlapPose>[0]
    const root = new THREE.Group()
    const seat = { playerId: 'bob', isHero: false, root, anchors: { shoulderR: [0.24, 1.2, -0.1], shoulderL: [-0.24, 1.2, -0.1] } } as unknown as Parameters<typeof applySlapPose>[1]
    const cue = { since: 0, weight: 1, point: new THREE.Vector3(0.8, 1.28, 0.2), push: new THREE.Vector3(1, 0, 0), side: 1 as const, ownerId: 'bob', hero: false }
    const moved = pose()
    applySlapPose(moved, seat, cue)
    expect(new THREE.Vector3(...moved.handR).distanceTo(cue.point)).toBeLessThan(0.2)
    expect(moved.handL).toEqual([-0.3, 0.9, -0.5])
    // The hole cards are not touched by any of it.
    expect([moved.cardLift, moved.cardCorner]).toEqual([0, 0])
    const other = pose()
    applySlapPose(other, { ...seat, playerId: 'ann' }, cue)
    expect(other.handR).toEqual([0.3, 0.9, -0.5])
    const none = pose()
    applySlapPose(none, seat, null)
    expect(none.handR).toEqual([0.3, 0.9, -0.5])
  })
})
