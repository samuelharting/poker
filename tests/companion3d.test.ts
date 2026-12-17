import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  angleDelta,
  chooseCompanionSide,
  companionLineFor,
  computeCompanionYaw,
  computeHeroCompanionPlacement,
  computeSeatCompanionPlacement,
  createCompanion,
  createCompanionRandom,
  disposeCompanion,
  ENTRANCE_SPIN,
  BLINK,
  getBlinkClosure,
  getNextBlinkGap,
  getSurpriseAmount,
  getEntranceDuration,
  getEntranceSpin,
  getEntranceSpinRate,
  GESTURE_DURATIONS,
  triggerCompanionGesture,
  type CompanionGesture,
  gestureEnvelope,
  getCompanionBubbleAnchor,
  getCompanionLine,
  heartTextureData,
  keyframe,
  computeServeSpot,
  hitsLuckyText,
  irisTextureData,
  isClearOfTable,
  pickCompanionGesture,
  SEAT_ONLY_GESTURES,
  solveTwoBoneElbow,
  springStep,
  WAISTBAND_COLORS,
  waistbandTextureData,
  updateCompanion,
  requestCompanionBody,
  type CompanionState,
} from '@/components/three/companion3D'
import { countLadyLuckWords, LADY_LUCK_LINES } from '@/lib/ladyLuckLines'
import { FELT_TOP_Y } from '@/components/three/tableArt'
import {
  TABLE_FELT_SEMI_AXIS_X,
  TABLE_FELT_SEMI_AXIS_Z,
  TABLE_SEAT_POSITIONS,
  TABLE_SEAT_SCALES,
  type TableVisualSeat,
} from '@/components/three/tableWagerLayout'
import { DESKTOP_CAMERA_FRAMING } from '@/components/three/cameraFraming'

function makeCamera() {
  const camera = new THREE.PerspectiveCamera(DESKTOP_CAMERA_FRAMING.fov, 1440 / 900, 0.1, 60)
  camera.position.set(...DESKTOP_CAMERA_FRAMING.position)
  camera.lookAt(new THREE.Vector3(...DESKTOP_CAMERA_FRAMING.lookAt))
  camera.updateMatrixWorld()
  return camera
}

function makeSeat(visualSeat: TableVisualSeat) {
  const root = new THREE.Group()
  const position = TABLE_SEAT_POSITIONS[visualSeat]
  root.position.set(position[0], position[1], position[2])
  root.scale.setScalar(TABLE_SEAT_SCALES[visualSeat])
  root.rotation.y = Math.atan2(position[0], position[2])
  root.updateMatrixWorld(true)
  return root
}

describe('companion3D math helpers', () => {
  it('wraps angle deltas to the shortest arc', () => {
    expect(angleDelta(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2)
    expect(angleDelta(Math.PI * 0.9, -Math.PI * 0.9)).toBeCloseTo(Math.PI * 0.2)
  })

  it('blends her facing between the player and the camera', () => {
    const at = new THREE.Vector3(0, 0, 0)
    const player = new THREE.Vector3(-1, 0, 0)
    const camera = new THREE.Vector3(0, 0, 1)
    expect(computeCompanionYaw(at, player, camera, 0)).toBeCloseTo(-Math.PI / 2)
    expect(computeCompanionYaw(at, player, camera, 1)).toBeCloseTo(0)
    expect(computeCompanionYaw(at, player, camera, 0.5)).toBeCloseTo(-Math.PI / 4)
  })

  it('eases keyframes and envelopes', () => {
    const keys = [[0, 0], [0.5, 1], [1, 0]] as const
    expect(keyframe(-1, keys)).toBe(0)
    expect(keyframe(0.5, keys)).toBe(1)
    expect(keyframe(0.25, keys)).toBeCloseTo(0.5)
    expect(gestureEnvelope(0)).toBe(0)
    expect(gestureEnvelope(0.5)).toBe(1)
    expect(gestureEnvelope(1)).toBe(0)
  })

  it('settles springs on their target', () => {
    let value = 0
    let velocity = 0
    for (let frame = 0; frame < 120; frame += 1) {
      ;[value, velocity] = springStep(value, velocity, 1, 1 / 60)
    }
    expect(value).toBeCloseTo(1, 2)
  })

  it('solves two-bone IK with bones of the right length', () => {
    const target = new THREE.Vector3(0.1, -0.3, 0.25)
    const elbow = solveTwoBoneElbow(target, new THREE.Vector3(0, 0, -1), 0.3, 0.27)
    expect(elbow.length()).toBeCloseTo(0.3, 5)
    expect(elbow.distanceTo(target)).toBeCloseTo(0.27, 5)
    // Pole pulls the elbow backward.
    expect(elbow.z).toBeLessThan(target.z * (0.3 / target.length()))
  })

  it('draws a heart texture that is solid in the middle and clear in the corners', () => {
    const size = 32
    const data = heartTextureData(size)
    const alpha = (x: number, y: number) => data[(y * size + x) * 4 + 3]!
    expect(alpha(16, 14)).toBeGreaterThan(200)
    expect(alpha(0, 0)).toBe(0)
    expect(alpha(size - 1, size - 1)).toBe(0)
  })
})

const LEGACY_OVERVIEW = { fov: 40, position: [0, 5.9, 12.2], lookAt: [0, 0.4, -0.6] } as const
const CAMERAS = [
  ['current desktop framing', DESKTOP_CAMERA_FRAMING],
  ['high overview framing', LEGACY_OVERVIEW],
] as const

function makeFramedCamera(framing: { fov: number; position: readonly number[]; lookAt: readonly number[] }) {
  const camera = new THREE.PerspectiveCamera(framing.fov, 1440 / 900, 0.1, 60)
  camera.position.set(framing.position[0]!, framing.position[1]!, framing.position[2]!)
  camera.lookAt(new THREE.Vector3(framing.lookAt[0]!, framing.lookAt[1]!, framing.lookAt[2]!))
  camera.updateMatrixWorld()
  return camera
}

describe.each(CAMERAS)('companion3D placement (%s)', (_label, framing) => {
  it('stands her beside the owner seat at the seat scale, apart from his head on screen', () => {
    const camera = makeFramedCamera(framing)
    for (const visualSeat of [1, 2, 3, 4, 5, 6, 7] as TableVisualSeat[]) {
      const seat = makeSeat(visualSeat)
      const side = chooseCompanionSide(seat, camera)
      const placement = computeSeatCompanionPlacement(seat, camera, side)
      expect(placement.scale).toBeCloseTo(TABLE_SEAT_SCALES[visualSeat])
      const seatPosition = seat.getWorldPosition(new THREE.Vector3())
      const offset = placement.position.clone().sub(seatPosition)
      expect(offset.length()).toBeGreaterThan(0.7)
      expect(offset.length()).toBeLessThan(1.3)
      const head = placement.head!.clone().project(camera)
      if (Math.abs(head.x) > 0.85 || head.z > 1) continue // the seat itself is off screen
      const ndc = placement.position.clone().setY(placement.position.y + 1.3).project(camera)
      expect(Math.abs(ndc.x)).toBeLessThan(1)
      expect(Math.abs(ndc.x - head.x)).toBeGreaterThan(0.02)
    }
  })

  it.each([['with the hero seat', true], ['camera only', false]] as const)(
    'stands the hero companion on the floor by the hero chair, left of view, clear of the table (%s)',
    (_mode, withSeat) => {
      const camera = makeFramedCamera(framing)
      const seat = withSeat ? makeSeat(0) : null
      const placement = computeHeroCompanionPlacement(camera, seat)
      const at = (height: number) => placement.position.clone().setY(placement.position.y + height * placement.scale)
      const chest = at(1.6).project(camera)
      const head = at(2.45).project(camera)
      // World space, believable size: ~0.85 of the hero's seat scale, feet on the floor.
      expect(placement.screenLocked).toBe(false)
      expect(placement.scale).toBeCloseTo((withSeat ? TABLE_SEAT_SCALES[0] : 1) * 0.85)
      expect(placement.position.y).toBeCloseTo(withSeat ? TABLE_SEAT_POSITIONS[0][1] : 0)
      // Never on the felt or rail.
      expect(isClearOfTable(placement.position, 0.3)).toBe(true)
      if (seat) {
        const seatPosition = seat.getWorldPosition(new THREE.Vector3())
        expect(Math.hypot(placement.position.x - seatPosition.x, placement.position.z - seatPosition.z)).toBeGreaterThan(0.8)
      }
      // Left side of the view (the DOM action tray lives bottom-right), chest and head on screen.
      expect(chest.x).toBeGreaterThan(-0.9)
      expect(chest.x).toBeLessThan(-0.3)
      expect(chest.y).toBeGreaterThan(-0.8)
      expect(head.y).toBeLessThan(1)
      expect(head.y).toBeGreaterThan(chest.y)
      // Turned 3/4 toward the lens.
      const towardCamera = Math.atan2(camera.position.x - placement.position.x, camera.position.z - placement.position.z)
      const turn = Math.abs(angleDelta(towardCamera, placement.yaw))
      expect(turn).toBeGreaterThan(0.2)
      expect(turn).toBeLessThan(0.9)
    }
  )
})

describe('companion3D serving', () => {
  it('sets the served cocktail on the felt just inside the rail, on her side of the seat', () => {
    const seat = makeSeat(4)
    const seatWorld = seat.getWorldPosition(new THREE.Vector3())
    const leftOf = computeServeSpot(seatWorld, seatWorld.clone().add(new THREE.Vector3(1, 0, 0)))
    const rightOf = computeServeSpot(seatWorld, seatWorld.clone().add(new THREE.Vector3(-1, 0, 0)))
    expect(leftOf.y).toBeCloseTo(FELT_TOP_Y)
    expect((leftOf.x / TABLE_FELT_SEMI_AXIS_X) ** 2 + (leftOf.z / TABLE_FELT_SEMI_AXIS_Z) ** 2).toBeLessThan(1)
    expect(leftOf.x).toBeGreaterThan(rightOf.x)
  })

  it('letters "LUCKY" in pink across the front of her black waistband', () => {
    expect(hitsLuckyText('LUCKY', -0.13 + 0.001, 0.66, 0.26, 0.32, 0.68)).toBe(true) // top-left of the L
    expect(hitsLuckyText('LUCKY', 0.2, 0.5, 0.26, 0.32, 0.68)).toBe(false)
    const width = 512
    const height = 32
    const data = waistbandTextureData(width, height)
    const pixel = (x: number, y: number) => Array.from(data.slice((y * width + x) * 4, (y * width + x) * 4 + 3))
    const { black, pink } = WAISTBAND_COLORS
    expect(pixel(10, 1)).toEqual([...pink]) // trim
    expect(pixel(10, 16)).toEqual([...black]) // plain black at the back
    let lettered = 0
    for (let x = Math.round(width * 0.45); x < width * 0.55; x += 1) if (pixel(x, 16).join() === pink.join()) lettered += 1
    expect(lettered).toBeGreaterThan(4)
  })

  it('draws an iris with a dark pupil and a catchlight', () => {
    const size = 64
    const data = irisTextureData(size)
    const pixel = (x: number, y: number) => Array.from(data.slice((y * size + x) * 4, (y * size + x) * 4 + 3))
    expect(Math.max(...pixel(32, 32))).toBeLessThan(40) // pupil
    const catchlight = pixel(Math.round((1 - 0.3) * size / 2), Math.round((1 + 0.36) * size / 2))
    expect(Math.min(...catchlight)).toBe(255)
  })
})

describe('companion3D gestures and lines', () => {
  it('never repeats the previous gesture, respects exclusions and keeps reduced motion to winks', () => {
    const random = createCompanionRandom(5)
    let previous = pickCompanionGesture('flirt', random, null)
    for (let index = 0; index < 40; index += 1) {
      const next = pickCompanionGesture('flirt', random, previous, false, SEAT_ONLY_GESTURES)
      expect(next).not.toBe(previous)
      expect(SEAT_ONLY_GESTURES).not.toContain(next)
      previous = next
    }
    expect(pickCompanionGesture('cheer', random, null, true)).toBe('wink')
  })

  it('picks deterministic lines from the right pool and fills in names', () => {
    const line = companionLineFor('sulk_leave', 'll-3-1', 1)
    expect(LADY_LUCK_LINES.sulk_leave).toContain(line)
    expect(companionLineFor('sulk_leave', 'll-3-1', 1)).toBe(line)
    expect(companionLineFor('sass_other', 'll-3-1', 2, 'Nova')).toContain('Nova')
  })
})

describe('companion3D runtime', () => {
  const baseState = (): NonNullable<CompanionState> => ({
    id: 'll-2-1', ownerId: 'bob', reason: 'streak', streak: 2, mood: 'arrive', since: 1, muted: false,
  })

  it('builds, enters, cheers, sulks off and disposes without WebGL, and never says a word', () => {
    const scene = new THREE.Scene()
    const camera = makeCamera()
    const seat = makeSeat(4)
    scene.add(seat)
    const runtime = createCompanion(scene)
    expect(runtime.group.visible).toBe(false)

    let time = 0
    let state: CompanionState = baseState()
    const lines = new Set<string>()
    const run = (seconds: number) => {
      for (let frame = 0; frame < seconds * 30; frame += 1) {
        time += 1 / 30
        updateCompanion(runtime, {
          time, delta: 1 / 30, reducedMotion: false, state, ownerSeat: seat, ownerIsHero: false, camera,
          table: { otherPlayerNames: ['Nova'] },
        })
        const line = getCompanionLine(runtime)
        if (line) lines.add(line)
      }
    }

    run(2.5)
    expect(runtime.group.visible).toBe(true)
    expect(runtime.group.position.distanceTo(seat.getWorldPosition(new THREE.Vector3()))).toBeLessThan(1.3)
    run(40)
    state = { ...state, mood: 'cheer', streak: 3, since: 2 }
    run(0.5)
    state = { ...state, mood: 'sulk_leave', since: 3 }
    run(2.7)
    expect(runtime.group.visible).toBe(false)
    // Owner: Lady Luck never talks.
    expect(lines.size).toBe(0)

    disposeCompanion(runtime)
    expect(runtime.group.parent).toBeNull()
  })

  it('blinks like a person: quick down, held shut, slower up, at uneven gaps', () => {
    const total = BLINK.close + BLINK.hold + BLINK.open
    expect(getBlinkClosure(-1)).toBe(0)
    expect(getBlinkClosure(0)).toBe(0)
    expect(getBlinkClosure(total + 0.01)).toBe(0)
    // Fully shut for at least two 60 fps frames (and one 30 fps frame), so no frame rate skips the close.
    expect(BLINK.hold).toBeGreaterThanOrEqual(1 / 30)
    expect(getBlinkClosure(BLINK.close)).toBe(1)
    expect(getBlinkClosure(BLINK.close + BLINK.hold)).toBe(1)
    // Closing is faster than opening, the whole blink stays under a third of a second.
    expect(BLINK.close).toBeLessThan(BLINK.open)
    expect(total).toBeLessThan(0.33)
    for (let step = 0; step <= 60; step += 1) {
      const value = getBlinkClosure((step / 60) * total)
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(1)
    }
    // Gaps of about 2 to 6 s, never a fixed beat.
    expect(getNextBlinkGap(0)).toBeCloseTo(BLINK.gap[0])
    expect(getNextBlinkGap(1)).toBeCloseTo(BLINK.gap[1])
    expect(getNextBlinkGap(0.5)).toBeLessThan((BLINK.gap[0] + BLINK.gap[1]) / 2)
    expect(BLINK.doubleGap).toBeGreaterThan(total)
  })

  it('keeps her surprise short and small', () => {
    expect(getSurpriseAmount(-1)).toBe(0)
    expect(getSurpriseAmount(0)).toBe(0)
    expect(getSurpriseAmount(0.4)).toBe(1)
    expect(getSurpriseAmount(1.5)).toBe(0)
    expect(getSurpriseAmount(9)).toBe(0)
  })

  it('does one slow full spin on her entrance and ends facing the same way (not with reduced motion)', () => {
    // One eased full turn of 3 to 4 s, after the walk-in (1.9 s) and a beat standing still.
    expect(ENTRANCE_SPIN.seconds).toBeGreaterThanOrEqual(3)
    expect(ENTRANCE_SPIN.seconds).toBeLessThanOrEqual(4)
    expect(ENTRANCE_SPIN.start).toBeGreaterThan(2)
    expect(getEntranceSpin(0, false)).toBe(0)
    expect(getEntranceSpin(ENTRANCE_SPIN.start, false)).toBe(0)
    expect(getEntranceSpin(ENTRANCE_SPIN.start + ENTRANCE_SPIN.seconds / 2, false)).toBeCloseTo(Math.PI)
    expect(getEntranceSpin(getEntranceDuration(false), false)).toBeCloseTo(Math.PI * 2)
    let previous = 0
    let fastest = 0
    for (let step = 1; step <= 240; step += 1) {
      const angle = getEntranceSpin((step / 240) * getEntranceDuration(false), false)
      expect(angle).toBeGreaterThanOrEqual(previous)
      fastest = Math.max(fastest, (angle - previous) / (getEntranceDuration(false) / 240))
      previous = angle
    }
    // Slow and even: never faster than half a turn a second, it starts and stops gently, and her
    // back is to the lens for as long as her front is (the middle half turn takes about half the time).
    expect(fastest).toBeLessThan(Math.PI)
    expect(getEntranceSpin(ENTRANCE_SPIN.start + 0.05, false)).toBeLessThan(0.02)
    const timeAt = (angle: number) => {
      for (let step = 0; step <= 4000; step += 1) {
        const elapsed = ENTRANCE_SPIN.start + (step / 4000) * ENTRANCE_SPIN.seconds
        if (getEntranceSpin(elapsed, false) >= angle) return elapsed
      }
      return Infinity
    }
    expect(timeAt(Math.PI * 1.5) - timeAt(Math.PI * 0.5)).toBeGreaterThan(1.1)
    // The turn rate eases in from rest, holds, and eases out to rest.
    expect(getEntranceSpinRate(ENTRANCE_SPIN.start, false)).toBe(0)
    expect(getEntranceSpinRate(ENTRANCE_SPIN.start + ENTRANCE_SPIN.seconds / 2, false)).toBe(1)
    expect(getEntranceSpinRate(ENTRANCE_SPIN.start + ENTRANCE_SPIN.seconds, false)).toBe(0)
    expect(getEntranceSpinRate(ENTRANCE_SPIN.start + 1, true)).toBe(0)
    // Reduced motion: no twirl, and the entrance is not held open for one.
    expect(getEntranceSpin(ENTRANCE_SPIN.start + 1, true)).toBe(0)
    expect(getEntranceDuration(true)).toBeLessThan(getEntranceDuration(false))

    const drive = (reducedMotion: boolean) => {
      const scene = new THREE.Scene()
      const camera = makeCamera()
      const before = camera.matrixWorld.clone()
      const seat = makeSeat(4)
      scene.add(seat)
      const runtime = createCompanion(scene)
      const state = baseState()
      let time = 0
      let turned = 0
      let last: number | null = null
      const yaws: number[] = []
      const spots: THREE.Vector3[] = []
      for (let frame = 0; frame < 8 * 60; frame += 1) {
        time += 1 / 60
        updateCompanion(runtime, { time, delta: 1 / 60, reducedMotion, state, ownerSeat: seat, ownerIsHero: false, camera })
        const yaw = runtime.group.rotation.y
        if (last !== null && time > ENTRANCE_SPIN.start) turned += angleDelta(last, yaw)
        if (time > ENTRANCE_SPIN.start && time < getEntranceDuration(false)) spots.push(runtime.group.position.clone())
        last = yaw
        yaws.push(yaw)
      }
      const moved = !camera.matrixWorld.equals(before)
      const drift = Math.max(0, ...spots.map(spot => spot.distanceTo(spots[0]!)))
      disposeCompanion(runtime)
      return { turned, end: yaws[yaws.length - 1]!, moved, drift }
    }
    const full = drive(false)
    const calm = drive(true)
    expect(Math.abs(full.turned)).toBeGreaterThan(Math.PI * 1.9)
    expect(Math.abs(full.turned)).toBeLessThan(Math.PI * 2.2)
    expect(Math.abs(calm.turned)).toBeLessThan(0.3)
    // Same facing as without the twirl once she has settled, and the camera never moved.
    expect(Math.abs(angleDelta(full.end, calm.end))).toBeLessThan(0.15)
    expect(full.moved).toBe(false)
    expect(calm.moved).toBe(false)
    // In place: she has finished walking in before she turns.
    expect(full.drift).toBeLessThan(0.02)
  })

  it('has a wave, a hip sway and a look at his cards, and keeps every gesture smooth', () => {
    for (const gesture of ['wave', 'hipSway', 'peekCards'] as const) {
      expect(GESTURE_DURATIONS[gesture]).toBeGreaterThan(2)
      expect(SEAT_ONLY_GESTURES).not.toContain(gesture)
    }
    const seen = new Set<string>()
    const random = createCompanionRandom(11)
    let previous: CompanionGesture | null = null
    for (let index = 0; index < 400; index += 1) {
      previous = pickCompanionGesture(index % 2 ? 'flirt' : 'cheer', random, previous)
      seen.add(previous)
    }
    for (const gesture of ['wave', 'hipSway', 'peekCards']) expect(seen).toContain(gesture)

    // Every gesture, played on the toon rig at 60 fps: no body channel or hand jumps in one frame,
    // her root never turns, and she is back at rest afterwards.
    for (const gesture of Object.keys(GESTURE_DURATIONS) as CompanionGesture[]) {
      const scene = new THREE.Scene()
      const camera = makeCamera()
      const seat = makeSeat(4)
      scene.add(seat)
      const runtime = createCompanion(scene)
      const state = baseState()
      let time = 0
      const step = () => {
        time += 1 / 60
        runtime.anim.nextGestureAt = time + 100
        updateCompanion(runtime, { time, delta: 1 / 60, reducedMotion: false, state, ownerSeat: seat, ownerIsHero: false, camera })
      }
      for (let frame = 0; frame < 8 * 60; frame += 1) step()
      const hand = () => runtime.rig.arms[1].hand.getWorldPosition(new THREE.Vector3())
      const head = () => runtime.rig.head.rotation.clone()
      const yaw = runtime.group.rotation.y
      triggerCompanionGesture(runtime, gesture)
      let lastHand = hand()
      let lastHead = head()
      let worstHand = 0
      let worstHead = 0
      let moved = 0
      for (let frame = 0; frame < (GESTURE_DURATIONS[gesture] + 1.5) * 60; frame += 1) {
        step()
        const nextHand = hand()
        const nextHead = head()
        worstHand = Math.max(worstHand, nextHand.distanceTo(lastHand))
        worstHead = Math.max(worstHead, Math.abs(nextHead.x - lastHead.x), Math.abs(nextHead.y - lastHead.y), Math.abs(nextHead.z - lastHead.z))
        moved += nextHand.distanceTo(lastHand) + Math.abs(nextHead.x - lastHead.x) + Math.abs(nextHead.y - lastHead.y) + Math.abs(nextHead.z - lastHead.z)
        lastHand = nextHand
        lastHead = nextHead
      }
      // No pops: under 0.09 units (about 3 cm) of hand travel and 2 degrees of head turn in any one frame.
      // (She steps to a new spot for the shoulder squeeze and the cheek kiss, so her hand travels with her.)
      if (gesture !== 'shoulderRub' && gesture !== 'cheekKiss') expect(worstHand, gesture).toBeLessThan(0.09)
      expect(worstHead, gesture).toBeLessThan(0.035)
      expect(moved, gesture).toBeGreaterThan(0.05)
      if (gesture !== 'shoulderRub' && gesture !== 'cheekKiss') expect(Math.abs(angleDelta(yaw, runtime.group.rotation.y)), gesture).toBeLessThan(0.05)
      expect(runtime.anim.gesture).toBeNull()
      disposeCompanion(runtime)
    }
  })

  it('hides when the owner seat is unknown and supports the hero placement', () => {
    const scene = new THREE.Scene()
    const camera = makeCamera()
    const runtime = createCompanion(scene)
    const state: CompanionState = { ...baseState(), ownerId: 'me' }
    updateCompanion(runtime, { time: 0.1, delta: 0.1, reducedMotion: true, state, ownerSeat: null, ownerIsHero: false, camera })
    expect(runtime.group.visible).toBe(false)
    updateCompanion(runtime, { time: 0.2, delta: 0.1, reducedMotion: true, state, ownerSeat: null, ownerIsHero: true, camera })
    expect(runtime.group.visible).toBe(true)
    disposeCompanion(runtime)
  })
})

describe('companion3D model', () => {
  const measure = () => {
    const scene = new THREE.Scene()
    const runtime = createCompanion(scene)
    const { rig } = runtime
    // Pose her once (legs are IK-driven), then measure in her own frame.
    const state: CompanionState = { id: 'll-measure', ownerId: 'me', reason: 'streak', streak: 2, mood: 'arrive', since: 1, muted: false }
    for (let frame = 1; frame <= 90; frame += 1) {
      updateCompanion(runtime, { time: frame / 30, delta: 1 / 30, reducedMotion: true, state, ownerSeat: null, ownerIsHero: true, camera: makeCamera() })
    }
    runtime.group.position.set(0, 0, 0)
    runtime.group.rotation.set(0, 0, 0)
    runtime.group.scale.setScalar(1)
    runtime.group.updateMatrixWorld(true)
    const body = new THREE.Box3()
    for (const child of rig.model.children) {
      if (child.name === 'tray' || child.name === 'cocktail') continue
      body.expandByObject(child)
    }
    // The skull (chin to crown, no hair) measured unrotated, in its own geometry.
    const faceGeometry = (rig.head.getObjectByName('face') as THREE.Mesh).geometry
    faceGeometry.computeBoundingBox()
    const face = faceGeometry.boundingBox!.clone()
    return { runtime, body, face }
  }

  it('has grown-up proportions: about seven heads tall with long legs', () => {
    const { runtime, body, face } = measure()
    const height = body.max.y - body.min.y
    const headHeight = face.max.y - face.min.y
    expect(body.min.y).toBeGreaterThan(-0.02)
    expect(height).toBeGreaterThan(2.4)
    expect(height).toBeLessThan(2.65)
    expect(height / headHeight).toBeGreaterThan(6.8)
    // Hip joints sit at about half her height.
    const hip = runtime.rig.legs[0].thigh.getWorldPosition(new THREE.Vector3())
    expect(hip.y / height).toBeGreaterThan(0.48)
    disposeCompanion(runtime)
  })

  it('wears a sports bra, bike shorts and sneakers, and stays cheap to draw', () => {
    const { runtime } = measure()
    const names = new Set<string>()
    let meshes = 0
    runtime.rig.model.traverse(object => {
      names.add(object.name)
      if ((object as THREE.Mesh).isMesh) meshes += 1
    })
    expect(names.has('sneaker')).toBe(true)
    expect(names.has('shirt')).toBe(false)
    const colors = runtime.rig.materials.all
      .filter((material): material is THREE.MeshToonMaterial => material instanceof THREE.MeshToonMaterial)
      .map(material => `#${material.color.getHexString()}`)
    expect(colors).toContain('#2a2731') // black performance fabric
    expect(colors).toContain('#ff4f9a') // pink accents
    expect(meshes).toBeLessThanOrEqual(93)
    disposeCompanion(runtime)
  })

  it('keeps her heels planted while her hips sway (leg IK)', () => {
    const scene = new THREE.Scene()
    const camera = makeCamera()
    const seat = makeSeat(4)
    const runtime = createCompanion(scene)
    const state: CompanionState = { id: 'll-legs', ownerId: 'bob', reason: 'streak', streak: 2, mood: 'arrive', since: 1, muted: false }
    let time = 0
    for (let frame = 0; frame < 150; frame += 1) {
      time += 1 / 30
      updateCompanion(runtime, { time, delta: 1 / 30, reducedMotion: false, state, ownerSeat: seat, ownerIsHero: false, camera })
      if (frame < 90 || frame % 10 !== 0) continue
      runtime.rig.model.updateMatrixWorld(true)
      for (const leg of runtime.rig.legs) {
        const shinEnd = leg.knee.localToWorld(new THREE.Vector3(0, -leg.lowerLength, 0))
        const ankle = leg.foot.getWorldPosition(new THREE.Vector3())
        expect(shinEnd.distanceTo(ankle) / runtime.group.scale.x).toBeLessThan(0.02)
      }
    }
    disposeCompanion(runtime)
  })
  it('defers the realistic body until summoned, and waits off screen for it instead of entering as the toon', () => {
    const scene = new THREE.Scene()
    const camera = makeCamera()
    const seat = makeSeat(4)
    scene.add(seat)
    const runtime = createCompanion(scene, { realisticModel: '/models/never-there.glb', deferBody: true })
    // Nothing downloads at creation.
    expect(runtime.body.status).toBe('off')
    const summon: CompanionState = { id: 'll-2-1', ownerId: 'bob', reason: 'streak', streak: 2, mood: 'arrive', since: 1, muted: false }
    let time = 0
    const run = (seconds: number, state: CompanionState | null) => {
      for (let frame = 0; frame < seconds * 60; frame += 1) {
        time += 1 / 60
        updateCompanion(runtime, { time, delta: 1 / 60, reducedMotion: false, state, ownerSeat: seat, ownerIsHero: false, camera })
      }
    }
    run(1, null)
    expect(runtime.body.status).toBe('off')
    // A summon starts the load and she stays hidden while it runs (the load cannot settle inside this synchronous loop).
    run(2, summon)
    expect(runtime.body.status).toBe('loading')
    expect(runtime.group.visible).toBe(false)
    // A load that takes too long does not keep her away for good.
    run(3, summon)
    expect(runtime.group.visible).toBe(true)
    requestCompanionBody(runtime)
    expect(runtime.body.status).toBe('loading')
    disposeCompanion(runtime)
  })
})
