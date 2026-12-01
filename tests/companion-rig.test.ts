import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import {
  attachCompanionBody,
  createCompanion,
  disposeCompanion,
  getCompanionBubbleAnchor,
  triggerCompanionGesture,
  updateCompanion,
  type CompanionGesture,
  type CompanionRuntime,
  type CompanionState,
} from '@/components/three/companion3D'
import {
  COMPANION_BODY_TUNING,
  COMPANION_MORPHS,
  createCompanionBody,
  getCompanionBodyAnchor,
  getCompanionRequiredBones,
  prepareCompanionBodyTemplate,
  type CompanionBodyTemplate,
} from '@/components/three/companionRig'
import { DESKTOP_CAMERA_FRAMING } from '@/components/three/cameraFraming'
import { TABLE_SEAT_POSITIONS, TABLE_SEAT_SCALES } from '@/components/three/tableWagerLayout'

/**
 * The realistic Lady Luck body against the real GLB (parsed from disk; node has
 * no WebGL, textures are stubbed). Checks the bone / morph mapping, that the
 * brain's poses land on the Biped skeleton and that she stands on the floor.
 */

// The shipped outfit variant (scripts/build-lady-luck.mjs): same meshes, bones and morphs as female-party-01.
const GLB = path.resolve(__dirname, '../public/models/avatars/rocketbox/lady-luck.glb')
let template: CompanionBodyTemplate

beforeAll(async () => {
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('document', { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  const buffer = readFileSync(GLB)
  const data = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => new GLTFLoader().parse(data, '', resolve, reject))
  template = prepareCompanionBodyTemplate(gltf.scene, GLB)
}, 30_000)

afterAll(() => {
  vi.unstubAllGlobals()
})

function makeCamera() {
  const camera = new THREE.PerspectiveCamera(DESKTOP_CAMERA_FRAMING.fov, 1440 / 900, 0.1, 60)
  camera.position.set(...DESKTOP_CAMERA_FRAMING.position)
  camera.lookAt(new THREE.Vector3(...DESKTOP_CAMERA_FRAMING.lookAt))
  camera.updateMatrixWorld()
  return camera
}

function makeSeat(index: 4) {
  const root = new THREE.Group()
  const position = TABLE_SEAT_POSITIONS[index]
  root.position.set(position[0], position[1], position[2])
  root.scale.setScalar(TABLE_SEAT_SCALES[index])
  root.rotation.y = Math.atan2(position[0], position[2])
  root.updateMatrixWorld(true)
  return root
}

const state: CompanionState = { id: 'll-real', ownerId: 'bob', reason: 'streak', streak: 2, mood: 'arrive', since: 1, muted: false }

function liveCompanion(options: { hero?: boolean; reducedMotion?: boolean } = {}) {
  const scene = new THREE.Scene()
  const camera = makeCamera()
  const seat = makeSeat(4)
  scene.add(seat)
  const runtime = createCompanion(scene)
  const body = createCompanionBody(template)
  attachCompanionBody(runtime, body)
  let time = 0
  let current: CompanionState = state
  const run = (seconds: number, each?: (frame: number) => void) => {
    for (let frame = 0; frame < seconds * 30; frame += 1) {
      time += 1 / 30
      updateCompanion(runtime, {
        time, delta: 1 / 30, reducedMotion: Boolean(options.reducedMotion), state: current,
        ownerSeat: options.hero ? null : seat, ownerIsHero: Boolean(options.hero), camera,
      })
      each?.(frame)
    }
  }
  const setState = (next: CompanionState) => { current = next }
  return { runtime, body, seat, camera, run, setState }
}

const worldOf = (object: THREE.Object3D) => object.getWorldPosition(new THREE.Vector3())

function expectFiniteSkeleton(runtime: CompanionRuntime) {
  runtime.body.body!.scene.traverse(object => {
    if (!(object as THREE.Bone).isBone) return
    for (const value of object.matrixWorld.elements) expect(Number.isFinite(value)).toBe(true)
  })
}

describe('Lady Luck realistic body (lady-luck.glb)', () => {
  it('has every bone the mapping uses and keeps only the face morphs it drives', () => {
    const names = new Set<string>()
    template.scene.traverse(object => names.add(object.name))
    for (const bone of getCompanionRequiredBones()) expect(names.has(bone)).toBe(true)
    // Biped quirks the rig compensates for.
    expect(template.scene.getObjectByName('Bip01_L_Thigh')!.parent!.name).toBe('Bip01_Spine')
    expect(template.scene.getObjectByName('Bip01_L_Clavicle')!.parent!.name).toBe('Bip01_Neck')
    const head = template.scene.getObjectByName('Head') as THREE.SkinnedMesh
    const hair = template.scene.getObjectByName('Hair') as THREE.SkinnedMesh
    expect(Object.keys(head.morphTargetDictionary!).sort()).toEqual([...COMPANION_MORPHS].sort())
    expect(head.geometry.morphAttributes.position!.length).toBe(COMPANION_MORPHS.length)
    // Lashes ride on the Hair mesh: blink must exist there too.
    expect(hair.morphTargetDictionary!.AK_09_EyeBlinkLeft).toBeTypeOf('number')
    expect(template.sourceHeight).toBeCloseTo(1.7531, 3)
  })

  it('maps "Left" morphs and Bip01_L bones to her left (+X)', () => {
    const head = template.scene.getObjectByName('Head') as THREE.SkinnedMesh
    const centroidX = (name: string) => {
      const delta = head.geometry.morphAttributes.position![head.morphTargetDictionary![name]!]!
      const position = head.geometry.getAttribute('position')
      let sum = 0
      let count = 0
      for (let index = 0; index < delta.count; index += 1) {
        if (Math.hypot(delta.getX(index), delta.getY(index), delta.getZ(index)) > 1e-4) {
          sum += position.getX(index)
          count += 1
        }
      }
      return sum / count
    }
    expect(centroidX('AK_09_EyeBlinkLeft')).toBeGreaterThan(0.02)
    expect(centroidX('AK_10_EyeBlinkRight')).toBeLessThan(-0.02)
    expect(centroidX('AK_44_MouthSmileLeft')).toBeGreaterThan(0)
    expect(worldOf(template.scene.getObjectByName('Bip01_L_Hand')!).x).toBeGreaterThan(0.3)
  })

  it('stands about 2.55 units tall on the floor beside the seat, feet planted while she idles', () => {
    const { runtime, body, run } = liveCompanion()
    run(2.5)
    expect(runtime.body.status).toBe('live')
    expect(runtime.group.visible).toBe(true)
    // Toon body hidden, tray and cocktail still there.
    expect(runtime.rig.hips.visible).toBe(false)
    expect(runtime.rig.tray.visible).toBe(true)
    const scale = runtime.group.scale.x
    const crown = getCompanionBodyAnchor(body, 'crown', new THREE.Vector3())
    const floor = runtime.group.position.y
    expect((crown.y - floor) / scale).toBeGreaterThan(2.3)
    expect((crown.y - floor) / scale).toBeLessThan(2.65)

    const feet = ['Bip01_L_Toe0', 'Bip01_R_Toe0'].map(name => body.bones.get(name)!)
    let first: THREE.Vector3[] | null = null
    let drift = 0
    // Idle only (no gesture steps her behind the chair or in for a kiss).
    runtime.anim.nextGestureAt = Infinity
    run(4, frame => {
      if (frame % 5 !== 0) return
      const now = feet.map(worldOf)
      for (const toe of now) {
        // Toes on the floor (a few cm at most at her scale).
        expect((toe.y - floor) / scale).toBeLessThan(0.08)
        expect((toe.y - floor) / scale).toBeGreaterThan(-0.05)
      }
      if (!first) first = now
      else drift = Math.max(drift, ...now.map((toe, index) => toe.distanceTo(first![index]!) / scale))
    })
    // Planted: hip sway and breathing never slide her feet.
    expect(drift).toBeLessThan(0.02)
    // Pose sanity in her own skeleton space (metres, her left = +X, forward = +Z).
    const local = (name: string) => body.scene.worldToLocal(worldOf(body.bones.get(name)!))
    for (const side of ['L', 'R']) {
      const hip = local(`Bip01_${side}_Thigh`)
      const knee = local(`Bip01_${side}_Calf`)
      const ankle = local(`Bip01_${side}_Foot`)
      // Knees bend forward, never backward.
      expect(knee.z).toBeGreaterThan((hip.z + ankle.z) / 2 - 0.005)
    }
    // Free (right) hand rests on her right hip; the tray hand is out in front at waist height.
    const right = local('Bip01_R_Hand')
    expect(right.x).toBeLessThan(-0.12)
    expect(right.y).toBeGreaterThan(0.8)
    expect(right.y).toBeLessThan(1.15)
    const left = local('Bip01_L_Hand')
    expect(left.z).toBeGreaterThan(0.1)
    expectFiniteSkeleton(runtime)
    disposeCompanion(runtime)
    expect(runtime.body.body).toBeNull()
  })

  it('carries the tray on an upturned left palm and reaches the brain\'s hand targets', () => {
    const { runtime, body, run } = liveCompanion()
    run(3)
    const hand = body.bones.get('Bip01_L_Hand')!
    const palmNormal = new THREE.Vector3(0, 1, 0).applyQuaternion(hand.getWorldQuaternion(new THREE.Quaternion()))
    expect(palmNormal.y).toBeGreaterThan(0.9)
    const palm = getCompanionBodyAnchor(body, 'palmLeft', new THREE.Vector3())
    const tray = worldOf(runtime.rig.tray)
    // Tray centre sits a little outboard of the palm (carried at her side, not across her body).
    expect(tray.distanceTo(palm) / runtime.group.scale.x).toBeLessThan(0.1)
    expect(tray.y).toBeGreaterThan(palm.y)
    // The bubble / sparkle anchors follow the real head.
    const bubble = new THREE.Vector3()
    expect(getCompanionBubbleAnchor(runtime, bubble)).toBe(true)
    expect(bubble.y).toBeGreaterThan(crownY(body))
    disposeCompanion(runtime)
  })

  it('rests her free hand on top of his chair back for the shoulder squeeze (contact target), tray still in hand', () => {
    const { runtime, body, seat, run } = liveCompanion()
    run(3)
    triggerCompanionGesture(runtime, 'shoulderRub')
    run(2.2)
    const shoulders = [runtime.anim.placement!.chairTop!]
    expect(runtime.anim.trayOnHead).toBeLessThan(0.05)
    for (const name of ['Bip01_R_Hand']) {
      const hand = worldOf(body.bones.get(name)!)
      const nearest = Math.min(...shoulders.map(shoulder => shoulder.distanceTo(hand)))
      // Wrist bone; the palm is ~5 cm further on, over the shoulder.
      expect(nearest / seat.scale.x).toBeLessThan(0.16)
    }
    disposeCompanion(runtime)
  })

  const GESTURES: CompanionGesture[] = ['wink', 'fingerGuns', 'blowKiss', 'hairFlip', 'lean', 'fan', 'chaChing', 'cheekKiss', 'cheer', 'eyeRoll', 'serve', 'shoulderRub']

  it.each([
    ['beside a seat', {}],
    ['as the hero\'s companion', { hero: true }],
    ['with reduced motion', { reducedMotion: true }],
  ] as const)('plays every gesture %s, then sulks off and comes back, on the real body', (_label, options) => {
    const { runtime, body, run, setState } = liveCompanion(options)
    run(3)
    let worstFoot = 0
    let worstBend = 0
    for (const gesture of GESTURES) {
      triggerCompanionGesture(runtime, gesture)
      run(GESTURE_SECONDS[gesture], () => {
        worstFoot = Math.max(worstFoot, ...body.state.footGap)
        worstBend = Math.max(worstBend, body.state.reachBend)
      })
      expect(runtime.body.status).toBe('live')
      expectFiniteSkeleton(runtime)
    }
    // Feet keep up with her steps (no leg left hanging off its plant).
    expect(worstFoot).toBeLessThan(0.03)
    expect(worstBend).toBeLessThanOrEqual(COMPANION_BODY_TUNING.reachBendMax + 1e-6)
    setState({ ...state, mood: 'sulk_leave', since: 3 })
    run(2.5)
    expect(runtime.group.visible).toBe(false)
    setState({ ...state, id: 'll-real-2', since: 4 })
    run(3)
    expect(runtime.group.visible).toBe(true)
    expect(runtime.body.status).toBe('live')
    expectFiniteSkeleton(runtime)
    disposeCompanion(runtime)
  })

  it.each(['lean', 'cheekKiss', 'serve', 'shoulderRub'] as const)('reaches the contact point in %s at least as well as the toon rig, without over-bowing', gesture => {
    const { runtime, body, run } = liveCompanion()
    run(3)
    triggerCompanionGesture(runtime, gesture)
    let closest = Infinity
    let toonClosest = Infinity
    let bend = 0
    run(GESTURE_SECONDS[gesture], () => {
      const arm = runtime.anim.arms[1]
      bend = Math.max(bend, body.state.reachBend)
      if (arm.contact < 0.9) return
      const target = runtime.rig.torso.localToWorld(arm.target.clone())
      const scale = runtime.group.scale.x
      closest = Math.min(closest, worldOf(body.bones.get('Bip01_R_Hand')!).distanceTo(target) / scale)
      toonClosest = Math.min(toonClosest, worldOf(runtime.rig.arms[1].hand).distanceTo(target) / scale)
    })
    expect(closest).toBeLessThan(toonClosest + 0.03)
    expect(bend).toBeLessThanOrEqual(COMPANION_BODY_TUNING.reachBendMax + 1e-6)
    disposeCompanion(runtime)
  })

  it('drives the face morphs on both the head and the lashes', () => {
    const { runtime, body, run } = liveCompanion()
    run(3)
    triggerCompanionGesture(runtime, 'blowKiss')
    run(0.7)
    const head = body.morphs.find(binding => binding.mesh.name === 'Head')!
    const lashes = body.morphs.find(binding => binding.mesh.name === 'Hair')!
    const influence = (binding: typeof head, name: (typeof COMPANION_MORPHS)[number]) => binding.mesh.morphTargetInfluences![binding.indices[name]!]!
    expect(influence(head, 'AK_38_MouthPucker')).toBeGreaterThan(0.3)
    // Eyes close dreamily into the kiss; the lashes follow the lids.
    expect(influence(head, 'AK_09_EyeBlinkLeft')).toBeGreaterThan(0.4)
    expect(Math.abs(influence(lashes, 'AK_09_EyeBlinkLeft') - influence(head, 'AK_09_EyeBlinkLeft'))).toBeLessThan(1e-6)
    disposeCompanion(runtime)
  })

  it('uses the players\' physical skin and hair program, alpha-tested hair and player shadow flags', () => {
    const body = createCompanionBody(template)
    const meshes: THREE.Mesh[] = []
    body.scene.traverse(object => { if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh) })
    const byName = (name: string) => meshes.find(mesh => mesh.name === name)!
    const hair = byName('Hair').material as THREE.MeshStandardMaterial
    const fringe = byName('Hair-fringe').material as THREE.MeshStandardMaterial
    expect(hair.alphaTest).toBe(COMPANION_BODY_TUNING.hairCutoff)
    expect(hair.transparent).toBe(false)
    expect(fringe.transparent).toBe(true)
    expect(fringe.depthWrite).toBe(false)
    expect(byName('Hair-fringe').castShadow).toBe(false)
    for (const name of ['Body', 'Head', 'Hair']) {
      expect(byName(name).castShadow).toBe(true)
      expect(byName(name).frustumCulled).toBe(false)
    }
    if (COMPANION_BODY_TUNING.shading === 'avatar') {
      expect(hair.userData.avatarRole).toBe('hair')
      // Head and body: one masked skin recipe (no seam at the collarbones). Every
      // anchor it patches must exist in three's physical shader.
      for (const name of ['Head', 'Body']) {
        const shader = { vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader, uniforms: {} }
        const material = byName(name).material as THREE.MeshStandardMaterial
        material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
        expect(shader.fragmentShader).toContain('ladyLuckSkin = llWarm')
        expect(shader.fragmentShader).toContain('avatarWrap = mix(')
        expect(shader.fragmentShader).toContain('float avatarHairGloss')
        expect(shader.fragmentShader).not.toContain('#include <lights_physical_pars_fragment>')
      }
    }
  })
})

const GESTURE_SECONDS: Record<CompanionGesture, number> = {
  wink: 1.4, fingerGuns: 2, blowKiss: 2.2, hairFlip: 1.9, lean: 3.7, fan: 2.7, chaChing: 2.1,
  cheekKiss: 3.1, cheer: 2.9, eyeRoll: 2, serve: 3.5, shoulderRub: 4.5,
}

function crownY(body: ReturnType<typeof createCompanionBody>) {
  return getCompanionBodyAnchor(body, 'crown', new THREE.Vector3()).y
}
