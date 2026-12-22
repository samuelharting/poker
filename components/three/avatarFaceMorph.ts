import type * as THREE from 'three'
import { ROCKETBOX_FACE_SHAPES } from './avatarRigAdapter'

/**
 * Blendshape faces (realistic rigs with ARKit-style shapes): the face
 * director's channels, blink and gaze are written to the head's (and the
 * lashes') morph targets instead of the procedural eye domes, brows and mouth.
 * Allocation free per frame.
 */

export type FaceShapeName = (typeof ROCKETBOX_FACE_SHAPES)[number]

const SHAPE_INDEX = Object.fromEntries(ROCKETBOX_FACE_SHAPES.map((name, index) => [name, index])) as Record<FaceShapeName, number>
export const FACE_SHAPE_COUNT = ROCKETBOX_FACE_SHAPES.length

export interface FaceMorphTarget {
  influences: number[]
  /** Morph index on this mesh per shape (ROCKETBOX_FACE_SHAPES order), -1 when absent. */
  index: Int16Array
}

export interface FaceMorphRig {
  targets: FaceMorphTarget[]
  /** Smoothed weights per shape (ROCKETBOX_FACE_SHAPES order). */
  weights: Float32Array
}

/** Every mesh with ARKit-style face shapes (head, lashes), or null when the model has none. */
export function findFaceMorphTargets(model: THREE.Object3D): FaceMorphRig | null {
  const targets: FaceMorphTarget[] = []
  model.traverse(object => {
    const mesh = object as THREE.Mesh
    const dictionary = mesh.morphTargetDictionary
    if (!mesh.isMesh || !dictionary || !mesh.morphTargetInfluences) return
    if (dictionary.AK_09_EyeBlinkLeft === undefined) return
    const index = new Int16Array(FACE_SHAPE_COUNT).fill(-1)
    ROCKETBOX_FACE_SHAPES.forEach((name, shape) => {
      const at = dictionary[name]
      if (at !== undefined) index[shape] = at
    })
    targets.push({ influences: mesh.morphTargetInfluences, index })
  })
  return targets.length > 0 ? { targets, weights: new Float32Array(FACE_SHAPE_COUNT) } : null
}

/** Channel values for one frame, already resolved to the character's left/right (ARKit "Left" = +x). */
export interface FaceMorphFrame {
  /** Eyelid openness per side (0 shut .. 1 open .. 1.32 wide), blink applied. Index 0 = left (+x). */
  open: [number, number]
  /** Lower-lid raise per side (-0.4..1). */
  lower: [number, number]
  browInner: [number, number]
  browOuter: [number, number]
  smile: [number, number]
  /** Gaze per eye: yaw (+ toward the character's left, radians), pitch (+ up). */
  yaw: [number, number]
  pitch: [number, number]
  open01: number
  width: number
  press: number
  purse: number
  teeth: number
  /** Mouth shift toward the character's left (+) / right (-). */
  shift: number
  wrinkle: number
  furrow: number
}

export function createFaceMorphFrame(): FaceMorphFrame {
  return {
    open: [1, 1], lower: [0, 0], browInner: [0, 0], browOuter: [0, 0], smile: [0, 0],
    yaw: [0, 0], pitch: [0, 0], open01: 0, width: 1, press: 0, purse: 0, teeth: 0, shift: 0, wrinkle: 0, furrow: 0,
  }
}

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value)
/** Gaze angle (radians) that maps to a full ARKit look shape. */
// (Round 12: 0.55 left the eyes pinned in the corners whenever the gaze sat near its limit, a
// sideways stare. Real eyes rarely hold far off centre.)
const LOOK_FULL = 0.72

/** Target weights from the frame (no smoothing: the channels are already springs). */
export function writeFaceMorphs(rig: FaceMorphRig, frame: FaceMorphFrame) {
  const w = rig.weights
  w.fill(0)
  const side = (left: FaceShapeName, right: FaceShapeName, values: readonly [number, number], scale = 1) => {
    w[SHAPE_INDEX[left]] += clamp01(values[0] * scale)
    w[SHAPE_INDEX[right]] += clamp01(values[1] * scale)
  }
  // (People round, filmed: winners bared their teeth and looked angry. The stretch and lower-lip shapes
  // are a wince's; on top of a smile they pull its corners flat, and the brows stayed down. A grin is
  // the corners and the cheeks, with the brow let go.)
  const grin = clamp01((Math.min(frame.smile[0], frame.smile[1]) - 0.15) / 0.55)
  const L = 0
  const R = 1
  // Lids.
  for (const s of [L, R] as const) {
    const blink = clamp01(1 - frame.open[s])
    const wide = clamp01((frame.open[s] - 1) / 0.32)
    const squint = clamp01(frame.lower[s]) * 0.75
    w[SHAPE_INDEX[s === L ? 'AK_09_EyeBlinkLeft' : 'AK_10_EyeBlinkRight']] = blink
    w[SHAPE_INDEX[s === L ? 'AK_21_EyeWideLeft' : 'AK_22_EyeWideRight']] = wide * (1 - blink)
    w[SHAPE_INDEX[s === L ? 'AK_19_EyeSquintLeft' : 'AK_20_EyeSquintRight']] = squint * (1 - blink * 0.6)
    w[SHAPE_INDEX[s === L ? 'AK_07_CheekSquintLeft' : 'AK_08_CheekSquintRight']] = clamp01(frame.lower[s] - 0.2) * 0.7 + clamp01(frame.smile[s] - 0.3) * (0.5 + 0.5 * grin)
  }
  // Brows: inner up is one shape for both; down and outer up are per side.
  const innerUp = Math.max(0, (frame.browInner[0] + frame.browInner[1]) * 0.5)
  w[SHAPE_INDEX.AK_03_BrowInnerUp] = clamp01(innerUp * (1 - 0.4 * grin))
  for (const s of [L, R] as const) {
    const down = Math.max(0, -frame.browInner[s]) * 0.85 + Math.max(0, -frame.browOuter[s]) * 0.4 + frame.furrow * 0.45
    // (Round 12: the Rocketbox brow-down shape is strong; at full scale a resting face read as a scowl.)
    w[SHAPE_INDEX[s === L ? 'AK_01_BrowDownLeft' : 'AK_02_BrowDownRight']] = clamp01(down * 0.7 * (1 - 0.8 * grin))
    w[SHAPE_INDEX[s === L ? 'AK_04_BrowOuterUpLeft' : 'AK_05_BrowOuterUpRight']] = clamp01(frame.browOuter[s])
  }
  // Gaze (ARKit "in" is toward the nose: for the left (+x) eye that is looking toward -x).
  for (const s of [L, R] as const) {
    const yaw = frame.yaw[s] / LOOK_FULL
    const pitch = frame.pitch[s] / LOOK_FULL
    const towardLeft = clamp01(yaw)
    const towardRight = clamp01(-yaw)
    if (s === L) {
      w[SHAPE_INDEX.AK_15_EyeLookOutLeft] = towardLeft
      w[SHAPE_INDEX.AK_13_EyeLookInLeft] = towardRight
      w[SHAPE_INDEX.AK_17_EyeLookUpLeft] = clamp01(pitch)
      w[SHAPE_INDEX.AK_11_EyeLookDownLeft] = clamp01(-pitch)
    } else {
      w[SHAPE_INDEX.AK_14_EyeLookInRight] = towardLeft
      w[SHAPE_INDEX.AK_16_EyeLookOutRight] = towardRight
      w[SHAPE_INDEX.AK_18_EyeLookUpRight] = clamp01(pitch)
      w[SHAPE_INDEX.AK_12_EyeLookDownRight] = clamp01(-pitch)
    }
  }
  // Mouth.
  // (The source smile shape at 1 barely turns the corners up: a grin needs about twice that.)
  w[SHAPE_INDEX.AK_44_MouthSmileLeft] = clamp01(frame.smile[0]) * (0.95 + 1.05 * grin)
  w[SHAPE_INDEX.AK_45_MouthSmileRight] = clamp01(frame.smile[1]) * (0.95 + 1.05 * grin)
  w[SHAPE_INDEX.AK_30_MouthFrownLeft] = clamp01(-frame.smile[0] * 0.9)
  w[SHAPE_INDEX.AK_31_MouthFrownRight] = clamp01(-frame.smile[1] * 0.9)
  // Real faces open the jaw much less than the cartoon mouth did (a grin, not a shout).
  w[SHAPE_INDEX.AK_25_JawOpen] = clamp01(frame.open01 * (0.45 - 0.17 * grin))
  const teeth = clamp01(frame.teeth)
  const lowerDown = (teeth * 0.22 + clamp01(frame.open01 - 0.3) * 0.15) * (1 - 0.85 * grin)
  w[SHAPE_INDEX.AK_34_MouthLowerDownLeft] = lowerDown
  w[SHAPE_INDEX.AK_35_MouthLowerDownRight] = lowerDown
  w[SHAPE_INDEX.AK_48_MouthUpperUpLeft] = teeth * 0.3 * (1 - 0.8 * grin) + clamp01(frame.wrinkle) * 0.25
  w[SHAPE_INDEX.AK_49_MouthUpperUpRight] = teeth * 0.3 * (1 - 0.8 * grin) + clamp01(frame.wrinkle) * 0.25
  const narrow = clamp01((1 - frame.width) * 2.2) + clamp01(frame.purse) * 0.6
  w[SHAPE_INDEX.AK_38_MouthPucker] = clamp01(narrow)
  const stretch = clamp01((frame.width - 1) * 2.5) * (1 - 0.9 * grin)
  w[SHAPE_INDEX.AK_46_MouthStretchLeft] = stretch
  w[SHAPE_INDEX.AK_47_MouthStretchRight] = stretch
  const press = clamp01(frame.press) * 0.7 * (1 - clamp01(frame.open01 * 2))
  w[SHAPE_INDEX.AK_36_MouthPressLeft] = press
  w[SHAPE_INDEX.AK_37_MouthPressRight] = press
  w[SHAPE_INDEX.AK_33_MouthLeft] = clamp01(frame.shift * 0.6)
  w[SHAPE_INDEX.AK_39_MouthRight] = clamp01(-frame.shift * 0.6)
  w[SHAPE_INDEX.AK_50_NoseSneerLeft] = clamp01(frame.wrinkle * 0.7)
  w[SHAPE_INDEX.AK_51_NoseSneerRight] = clamp01(frame.wrinkle * 0.7)

  for (const target of rig.targets) {
    const influences = target.influences
    const index = target.index
    for (let shape = 0; shape < FACE_SHAPE_COUNT; shape += 1) {
      const at = index[shape]!
      if (at >= 0) influences[at] = w[shape]!
    }
  }
}

export function resetFaceMorphs(rig: FaceMorphRig) {
  rig.weights.fill(0)
  for (const target of rig.targets) target.influences.fill(0)
}
