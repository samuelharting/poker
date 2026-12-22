import * as THREE from 'three'
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js'
import { ForearmSkeleton, spreadForearm } from './forearmSkeleton'

/**
 * Drops a Microsoft Rocketbox avatar (3ds Max Biped skeleton, "Bip01 ..." bones,
 * metres, A-pose bind, ARKit/FACS face shapes) into the Quaternius rig every
 * avatar system here was written for, at load time:
 *
 *  1. The Rocketbox mesh is RE-POSED on the CPU from its A-pose into the
 *     template rig's bind pose (each limb segment aimed along the template's
 *     segment; forearm and hand twisted so the palm matches), so animation
 *     deltas authored against the template bind read the same on this body.
 *  2. The template's own bones (cloned) are moved onto the Rocketbox joints,
 *     keeping the template's bind ROTATIONS and scale. Every rotation-based
 *     system (idle clip, seated legs, spine lean, finger curls about local -X,
 *     collarbone, IK) therefore sees exactly the axes it was tuned for.
 *  3. The re-posed mesh is skinned to those bones (plus re-created Biped-only
 *     bones such as the face, eye and toe joints, parented under them), and the
 *     template's Quaternius meshes are dropped.
 *  4. The template clips are kept, rotation tracks only (Hips keeps its
 *     translation, offset to the new hip joint), so the idle still plays.
 *  5. Face shapes are pruned to the ones the face driver uses.
 *
 * All bone names below were checked against the converted GLBs (manifest.json
 * and scripts/convert-rocketbox.mjs: three's GLTFLoader turns spaces into "_").
 */

/** Quaternius bone -> Rocketbox (Biped) bone, as three names them after loading. */
export const ROCKETBOX_BONE_MAP: Readonly<Record<string, string>> = (() => {
  const map: Record<string, string> = {
    Hips: 'Bip01_Pelvis',
    Abdomen: 'Bip01_Spine',
    Torso: 'Bip01_Spine1',
    Chest: 'Bip01_Spine2',
    Neck: 'Bip01_Neck',
    Head: 'Bip01_Head',
  }
  for (const [q, b] of [['L', 'L'], ['R', 'R']] as const) {
    map[`Shoulder${q}`] = `Bip01_${b}_Clavicle`
    map[`UpperArm${q}`] = `Bip01_${b}_UpperArm`
    map[`LowerArm${q}`] = `Bip01_${b}_Forearm`
    map[`Wrist${q}`] = `Bip01_${b}_Hand`
    // Quaternius fingers have a metacarpal (1, at the wrist) plus three phalanges (2-4);
    // Biped fingers are the three phalanges only. The thumb is three bones in both.
    map[`Thumb1${q}`] = `Bip01_${b}_Finger0`
    map[`Thumb2${q}`] = `Bip01_${b}_Finger01`
    map[`Thumb3${q}`] = `Bip01_${b}_Finger02`
    ;(['Index', 'Middle', 'Ring', 'Pinky'] as const).forEach((finger, index) => {
      const n = index + 1
      map[`${finger}2${q}`] = `Bip01_${b}_Finger${n}`
      map[`${finger}3${q}`] = `Bip01_${b}_Finger${n}1`
      map[`${finger}4${q}`] = `Bip01_${b}_Finger${n}2`
    })
    map[`UpperLeg${q}`] = `Bip01_${b}_Thigh`
    map[`LowerLeg${q}`] = `Bip01_${b}_Calf`
    // Feet stay Biped bones under the shin: the template's Foot hangs off Root (an IK leftover),
    // so a seated, bent leg would leave the feet planted where a standing pose put them.
  }
  return map
})()

/** The face shapes the blendshape face driver writes (avatarFace.ts); the rest are dropped. */
export const ROCKETBOX_FACE_SHAPES = [
  'AK_01_BrowDownLeft', 'AK_02_BrowDownRight', 'AK_03_BrowInnerUp', 'AK_04_BrowOuterUpLeft', 'AK_05_BrowOuterUpRight',
  'AK_07_CheekSquintLeft', 'AK_08_CheekSquintRight', 'AK_09_EyeBlinkLeft', 'AK_10_EyeBlinkRight',
  'AK_11_EyeLookDownLeft', 'AK_12_EyeLookDownRight', 'AK_13_EyeLookInLeft', 'AK_14_EyeLookInRight',
  'AK_15_EyeLookOutLeft', 'AK_16_EyeLookOutRight', 'AK_17_EyeLookUpLeft', 'AK_18_EyeLookUpRight',
  'AK_19_EyeSquintLeft', 'AK_20_EyeSquintRight', 'AK_21_EyeWideLeft', 'AK_22_EyeWideRight',
  'AK_25_JawOpen', 'AK_30_MouthFrownLeft', 'AK_31_MouthFrownRight', 'AK_33_MouthLeft', 'AK_39_MouthRight',
  'AK_34_MouthLowerDownLeft', 'AK_35_MouthLowerDownRight', 'AK_36_MouthPressLeft', 'AK_37_MouthPressRight',
  'AK_38_MouthPucker', 'AK_44_MouthSmileLeft', 'AK_45_MouthSmileRight', 'AK_46_MouthStretchLeft', 'AK_47_MouthStretchRight',
  'AK_48_MouthUpperUpLeft', 'AK_49_MouthUpperUpRight', 'AK_50_NoseSneerLeft', 'AK_51_NoseSneerRight',
] as const

/** Hips-to-head length (metres) of an average Rocketbox adult (men ~0.69, women ~0.60). */
const ROCKETBOX_REFERENCE_TORSO = 0.66

/** Marks an adapted model (scene userData) so cosmetics that only fit the Quaternius bodies can skip it. */
export const REALISTIC_RIG_KEY = 'avatarRig'
export const REALISTIC_RIG_VALUE = 'rocketbox'

export function isRealisticAvatarRig(root: THREE.Object3D | null | undefined): boolean {
  if (!root) return false
  if (root.userData[REALISTIC_RIG_KEY] === REALISTIC_RIG_VALUE) return true
  return root.children.some(child => child.userData[REALISTIC_RIG_KEY] === REALISTIC_RIG_VALUE)
}

/** Segment aims for the re-pose: Rocketbox bone -> child joint, matched to the template's segment. */
interface Aim {
  bone: string
  child: string
  tFrom: string
  tTo: string
  /** Twist about the aimed axis so the palm/knuckle line matches (bone names: rb a->b vs template a->b). */
  twist?: { rb: [string, string]; t: [string, string] }
}

function aimsFor(side: 'L' | 'R'): Aim[] {
  const b = (name: string) => `Bip01_${side}_${name}`
  const knuckles = { rb: [b('Finger1'), b('Finger4')] as [string, string], t: [`Index2${side}`, `Pinky2${side}`] as [string, string] }
  const aims: Aim[] = [
    // (The collarbone keeps its own angle: aiming it up like the cartoon template's raised
    // shoulders hunched the jacket and tore the skin at the shoulder.)
    { bone: b('UpperArm'), child: b('Forearm'), tFrom: `UpperArm${side}`, tTo: `LowerArm${side}` },
    { bone: b('Forearm'), child: b('Hand'), tFrom: `LowerArm${side}`, tTo: `Wrist${side}`, twist: knuckles },
    { bone: b('Hand'), child: b('Finger2'), tFrom: `Wrist${side}`, tTo: `Middle2${side}`, twist: knuckles },
    // (The thumb keeps its own angle: the cartoon thumb's sat so differently that aiming it tore the web.)
    { bone: b('Thigh'), child: b('Calf'), tFrom: `UpperLeg${side}`, tTo: `LowerLeg${side}` },
    { bone: b('Calf'), child: b('Foot'), tFrom: `LowerLeg${side}`, tTo: `Foot${side}` },
  ]
  ;(['Index', 'Middle', 'Ring', 'Pinky'] as const).forEach((finger, index) => {
    const n = index + 1
    aims.push({ bone: b(`Finger${n}`), child: b(`Finger${n}1`), tFrom: `${finger}2${side}`, tTo: `${finger}3${side}` })
    aims.push({ bone: b(`Finger${n}1`), child: b(`Finger${n}2`), tFrom: `${finger}3${side}`, tTo: `${finger}4${side}` })
  })
  return aims
}

const AIMS: ReadonlyMap<string, Aim> = new Map([...aimsFor('L'), ...aimsFor('R')].map(aim => [aim.bone, aim]))

const isHairCards = (mesh: THREE.Mesh) => {
  const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
  return Boolean(material && material.alphaTest > 0 && /hair/i.test(material.name))
}

/**
 * Hair cards are flat, double-sided strips at every angle; lit with their own
 * normals they break into light and dark shards. Comb the normals out from the
 * skull (radial; the card's own facing is dropped), the usual
 * game-hair trick, so the hair shades as one volume (the shader keeps these
 * normals on back faces too).
 */
function combHairNormals(geometry: THREE.BufferGeometry, centre: THREE.Vector3) {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined
  if (!normal) return
  const out = new THREE.Vector3()
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    out.fromBufferAttribute(position, vertex).sub(centre)
    if (out.lengthSq() < 1e-12) continue
    // Fully combed (radial): any of the card's own facing left shades each card as its own facet.
    out.normalize()
    normal.setXYZ(vertex, out.x, out.y, out.z)
  }
  normal.needsUpdate = true
}

/**
 * `avatarScalp` on the head: 1 within `near` of any hair card vertex, fading to 0 at `far`
 * (both meshes in the same space). The scalp's painted hair then shades matte, like the cards.
 */
const cellKey = (x: number, y: number, z: number) => `${x},${y},${z}`

function markScalp(head: THREE.BufferGeometry, hair: THREE.BufferGeometry, near: number, far: number, isLash: (vertex: number) => boolean) {
  const headPos = head.getAttribute('position')
  const hairPos = hair.getAttribute('position')
  const cell = far
  const grid = new Map<string, number[]>()
  for (let i = 0; i < hairPos.count; i += 1) {
    // Lashes share the hair mesh: they must not turn the eyelids into scalp.
    if (isLash(i)) continue
    const key = cellKey(Math.floor(hairPos.getX(i) / cell), Math.floor(hairPos.getY(i) / cell), Math.floor(hairPos.getZ(i) / cell))
    const list = grid.get(key)
    if (list) list.push(i)
    else grid.set(key, [i])
  }
  const mask = new Float32Array(headPos.count)
  let marked = 0
  for (let v = 0; v < headPos.count; v += 1) {
    const x = headPos.getX(v)
    const y = headPos.getY(v)
    const z = headPos.getZ(v)
    const cx = Math.floor(x / cell)
    const cy = Math.floor(y / cell)
    const cz = Math.floor(z / cell)
    let best = Infinity
    for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) for (let dz = -1; dz <= 1; dz += 1) {
      const list = grid.get(cellKey(cx + dx, cy + dy, cz + dz))
      if (!list) continue
      for (const i of list) best = Math.min(best, Math.hypot(hairPos.getX(i) - x, hairPos.getY(i) - y, hairPos.getZ(i) - z))
    }
    const t = Math.min(1, Math.max(0, (far - best) / (far - near)))
    mask[v] = t * t * (3 - 2 * t)
    if (mask[v]! > 0.5) marked += 1
  }
  if (marked > 0) head.setAttribute('avatarScalp', new THREE.BufferAttribute(mask, 1))
}

export interface AdaptedRig {
  scene: THREE.Group
  animations: THREE.AnimationClip[]
}

const pos = (m: THREE.Matrix4, out = new THREE.Vector3()) => out.setFromMatrixPosition(m)

/** Rotates the matrix's frame about its own origin by `q` (world space). */
function rotateAboutOrigin(m: THREE.Matrix4, q: THREE.Quaternion) {
  const p = pos(m)
  const r = new THREE.Matrix4().makeRotationFromQuaternion(q)
  const t = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)
  const ti = new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z)
  m.premultiply(ti).premultiply(r).premultiply(t)
}

function firstSkinned(root: THREE.Object3D, minBones = 1): THREE.SkinnedMesh | null {
  let found: THREE.SkinnedMesh | null = null
  root.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (!found && mesh.isSkinnedMesh && mesh.skeleton && mesh.skeleton.bones.length >= minBones) found = mesh
  })
  return found
}

/**
 * Builds a Quaternius-compatible model from a loaded Rocketbox scene and a
 * loaded Quaternius template scene + clips. Neither input is modified (the
 * template is cloned; the Rocketbox geometry is copied).
 */
export function adaptRocketboxRig(
  rbScene: THREE.Object3D,
  templateScene: THREE.Object3D,
  templateClips: readonly THREE.AnimationClip[]
): AdaptedRig {
  rbScene.updateMatrixWorld(true)
  const rbMeshes: THREE.SkinnedMesh[] = []
  rbScene.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (mesh.isSkinnedMesh && mesh.skeleton) rbMeshes.push(mesh)
  })
  if (rbMeshes.length === 0) throw new Error('Rocketbox scene has no skinned mesh')
  const rbSkeleton = rbMeshes[0]!.skeleton
  const rbBones = rbSkeleton.bones
  const rbIndex = new Map(rbBones.map((bone, index) => [bone.name, index]))
  // Bind joints in world space: three binds glTF skins with an identity bind matrix, so the bind
  // shape sits at the skinned mesh node's world transform (the armature scale/axes for Quaternius).
  const rbMeshWorld = rbMeshes[0]!.matrixWorld
  const rbBind = rbSkeleton.boneInverses.map(inverse => rbMeshWorld.clone().multiply(inverse.clone().invert()))

  const scene = cloneSkeleton(templateScene) as THREE.Group
  scene.updateMatrixWorld(true)
  const templateMesh = firstSkinned(scene, 20)
  if (!templateMesh) throw new Error('Template scene has no skinned rig')
  const tSkeleton = templateMesh.skeleton
  const tBones = new Map(tSkeleton.bones.map(bone => [bone.name, bone]))
  // The template's REST pose (arms down, as the idle and the seated poses hold them), not its
  // T-pose bind: the body is re-posed into it and bound there, so everyday poses are small
  // rotations from the bind and linear skinning does not collapse the shoulders.
  void tSkeleton.boneInverses
  const tBind = new Map(tSkeleton.bones.map(bone => [bone.name, bone.matrixWorld.clone()]))
  const tPos = (name: string) => {
    const m = tBind.get(name)
    if (!m) throw new Error(`Template rig has no ${name}`)
    return pos(m)
  }
  const rbPos = (name: string) => {
    const index = rbIndex.get(name)
    if (index === undefined) throw new Error(`Rocketbox rig has no ${name}`)
    return pos(rbBind[index]!)
  }
  for (const [q, b] of Object.entries(ROCKETBOX_BONE_MAP)) {
    if (!tBind.has(q)) throw new Error(`Template rig has no ${q}`)
    if (!rbIndex.has(b)) throw new Error(`Rocketbox rig has no ${b}`)
  }

  // ---- similarity: Rocketbox metres -> template space, hips on hips, same hips-to-head length ----
  const tHips = tPos('Hips')
  const rbHips = rbPos('Bip01_Pelvis')
  // One scale for every person (from a typical adult hips-to-head length), so women stay
  // smaller than men; the hips land on the template hips, where the seat expects them.
  const k = tPos('Head').distanceTo(tHips) / ROCKETBOX_REFERENCE_TORSO
  const S = new THREE.Matrix4().makeTranslation(tHips.x, tHips.y, tHips.z)
    .multiply(new THREE.Matrix4().makeScale(k, k, k))
    .multiply(new THREE.Matrix4().makeTranslation(-rbHips.x, -rbHips.y, -rbHips.z))

  // ---- re-pose the Rocketbox bones into the template's bind pose ----
  const rest = rbBind.map(m => S.clone().multiply(m))
  const posed: THREE.Matrix4[] = new Array(rbBones.length)
  const parentIndex = rbBones.map(bone => (bone.parent && (bone.parent as THREE.Bone).isBone ? rbIndex.get(bone.parent.name) ?? -1 : -1))
  const childPos = (parentPosed: THREE.Matrix4, parent: number, child: number) =>
    pos(parentPosed.clone().multiply(rest[parent]!.clone().invert().multiply(rest[child]!)))
  const swing = new THREE.Quaternion()
  const solve = (index: number): THREE.Matrix4 => {
    if (posed[index]) return posed[index]!
    const parent = parentIndex[index]!
    const m = parent < 0 ? rest[index]!.clone() : solve(parent).clone().multiply(rest[parent]!.clone().invert().multiply(rest[index]!))
    const aim = AIMS.get(rbBones[index]!.name)
    if (aim) {
      const child = rbIndex.get(aim.child)!
      const origin = pos(m)
      const current = childPos(m, index, child).sub(origin).normalize()
      const target = tPos(aim.tTo).sub(tPos(aim.tFrom)).normalize()
      if (current.lengthSq() > 0.5 && target.lengthSq() > 0.5) {
        swing.setFromUnitVectors(current, target)
        rotateAboutOrigin(m, swing)
      }
      if (aim.twist) {
        // Line across the knuckles (index -> pinky), posed under this bone, against the template's.
        const a = rbIndex.get(aim.twist.rb[0])!
        const b = rbIndex.get(aim.twist.rb[1])!
        const hand = rbIndex.get(rbBones[index]!.name.replace(/Forearm$/, 'Hand'))!
        const handPosed = index === hand ? m : m.clone().multiply(rest[index]!.clone().invert().multiply(rest[hand]!))
        const across = childPos(handPosed, hand, b).sub(childPos(handPosed, hand, a))
        const want = tPos(aim.twist.t[1]).sub(tPos(aim.twist.t[0]))
        const axis = target.clone()
        across.addScaledVector(axis, -across.dot(axis))
        want.addScaledVector(axis, -want.dot(axis))
        if (across.lengthSq() > 1e-10 && want.lengthSq() > 1e-10) {
          across.normalize()
          want.normalize()
          const angle = Math.atan2(axis.dot(across.clone().cross(want)), across.dot(want))
          // The forearm takes most of the roll, the hand the rest.
          const share = /Forearm$/.test(rbBones[index]!.name) ? 0.8 : 1
          rotateAboutOrigin(m, new THREE.Quaternion().setFromAxisAngle(axis, angle * share))
        }
      }
    }
    posed[index] = m
    return m
  }
  rbBones.forEach((_bone, index) => solve(index))

  // ---- the new skeleton: template bones on the Rocketbox joints, template bind rotations ----
  const newBind = new Map<THREE.Bone, THREE.Matrix4>()
  const decompose = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() }
  const withPosition = (m: THREE.Matrix4, p: THREE.Vector3) => {
    m.decompose(decompose.p, decompose.q, decompose.s)
    return new THREE.Matrix4().compose(p, decompose.q, decompose.s)
  }
  const rbToT = new Map(Object.entries(ROCKETBOX_BONE_MAP).map(([q, b]) => [b, q]))
  for (const [name, bone] of tBones) {
    const bind = tBind.get(name)!
    const rb = ROCKETBOX_BONE_MAP[name]
    if (rb) newBind.set(bone, withPosition(bind, pos(posed[rbIndex.get(rb)!]!)))
    else if (/^(Index|Middle|Ring|Pinky)1[LR]$/.test(name)) {
      // Metacarpals start at the wrist, as in the template.
      newBind.set(bone, withPosition(bind, pos(posed[rbIndex.get(ROCKETBOX_BONE_MAP[`Wrist${name.slice(-1)}`]!)!]!)))
    } else newBind.set(bone, bind.clone())
  }
  // Biped-only joints (face, eyes, jaw, toes, the Bip01 root): new bones at their re-posed pose.
  const newBones: THREE.Bone[] = new Array(rbBones.length)
  const createdParent = new Map<THREE.Bone, THREE.Bone>()
  const boneFor = (index: number): THREE.Bone => {
    if (newBones[index]) return newBones[index]!
    const name = rbBones[index]!.name
    const mapped = rbToT.get(name)
    let bone: THREE.Bone
    if (mapped) bone = tBones.get(mapped)!
    else {
      bone = new THREE.Bone()
      bone.name = name
      const parent = parentIndex[index]!
      createdParent.set(bone, parent >= 0 ? boneFor(parent) : tBones.get('Root') ?? tBones.get('Hips')!)
      newBind.set(bone, posed[index]!.clone())
    }
    newBones[index] = bone
    return bone
  }
  rbBones.forEach((_bone, index) => boneFor(index))

  // Local transforms from the new bind world matrices (parents first: template order, then created).
  const parentWorld = (bone: THREE.Object3D): THREE.Matrix4 => {
    const parent = createdParent.get(bone as THREE.Bone) ?? bone.parent
    if (!parent) return new THREE.Matrix4()
    return newBind.get(parent as THREE.Bone) ?? parent.matrixWorld
  }
  const setLocal = (bone: THREE.Bone) => {
    const local = parentWorld(bone).clone().invert().multiply(newBind.get(bone)!)
    local.decompose(bone.position, bone.quaternion, bone.scale)
  }
  const templateHipsLocal = tBones.get('Hips')!.position.clone()
  // The template's node rest rotations (arms down, fingers relaxed) differ from its bind (T-pose):
  // instances must start from the same rest as the Quaternius rigs (the hand shapes build on it).
  const restRotation = new Map([...tBones.values()].map(bone => [bone, bone.quaternion.clone()]))
  for (const bone of tBones.values()) setLocal(bone)
  for (const [bone, parent] of createdParent) {
    parent.add(bone)
  }
  for (const bone of createdParent.keys()) setLocal(bone)
  // Two helpers on each elbow, so the sleeve turns over along the forearm and not all at its start.
  for (const side of ['R', 'L'] as const) for (const name of [`Elbow${side}`, `Fore${side}`]) {
    const lower = tBones.get(`LowerArm${side}`)!
    const helper = new THREE.Bone()
    helper.name = name
    helper.position.copy(lower.position)
    helper.quaternion.copy(lower.quaternion)
    helper.scale.copy(lower.scale)
    lower.parent!.add(helper)
    newBones.push(helper)
  }
  scene.updateMatrixWorld(true)

  // ---- re-posed geometry, skinned to the new skeleton ----
  const toRest = rest.map(m => m.clone().invert())
  const skinMatrices = posed.map((m, index) => m.clone().multiply(toRest[index]!))
  const skeleton = new ForearmSkeleton(newBones)
  for (const [bone, rotation] of restRotation) bone.quaternion.copy(rotation)
  scene.updateMatrixWorld(true)
  const removed: THREE.Object3D[] = []
  scene.traverse(object => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) removed.push(object)
  })
  removed.forEach(object => object.removeFromParent())

  // Skull centre (template space, re-posed): the head joint, up a little and toward the face.
  const headCentre = pos(posed[rbIndex.get('Bip01_Head')!]!).add(new THREE.Vector3(0, 0.09 * k, 0.02 * k))
  const built: THREE.SkinnedMesh[] = []
  const blended = new THREE.Matrix4()
  const scratch = new THREE.Matrix4()
  const normalMatrix = new THREE.Matrix3()
  const v = new THREE.Vector3()
  for (const source of rbMeshes) {
    const geometry = source.geometry.clone()
    const position = geometry.getAttribute('position') as THREE.BufferAttribute
    const normal = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined
    const skinIndex = geometry.getAttribute('skinIndex')
    const skinWeight = geometry.getAttribute('skinWeight')
    // Keep only the face shapes the driver uses.
    const dictionary = source.morphTargetDictionary ?? {}
    const keep = ROCKETBOX_FACE_SHAPES.filter(name => dictionary[name] !== undefined)
    const morphPos = geometry.morphAttributes.position ?? []
    const morphNormal = geometry.morphAttributes.normal ?? []
    const keptPos = keep.map(name => (morphPos[dictionary[name]!] as THREE.BufferAttribute).clone())
    const keptNormal = morphNormal.length ? keep.map(name => (morphNormal[dictionary[name]!] as THREE.BufferAttribute).clone()) : []
    const toWorld = source.matrixWorld.clone().multiply(source.bindMatrix)
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      blended.elements.fill(0)
      for (let slot = 0; slot < 4; slot += 1) {
        const weight = skinWeight.getComponent(vertex, slot)
        if (weight <= 0) continue
        const m = skinMatrices[skinIndex.getComponent(vertex, slot)]!.elements
        for (let e = 0; e < 16; e += 1) blended.elements[e] += m[e]! * weight
      }
      scratch.copy(blended).multiply(S).multiply(toWorld)
      v.fromBufferAttribute(position, vertex).applyMatrix4(scratch)
      position.setXYZ(vertex, v.x, v.y, v.z)
      normalMatrix.setFromMatrix4(scratch)
      if (normal) {
        v.fromBufferAttribute(normal, vertex).applyMatrix3(normalMatrix).normalize()
        normal.setXYZ(vertex, v.x, v.y, v.z)
      }
      for (const target of keptPos) {
        v.fromBufferAttribute(target, vertex).applyMatrix3(normalMatrix)
        target.setXYZ(vertex, v.x, v.y, v.z)
      }
      for (const target of keptNormal) {
        v.fromBufferAttribute(target, vertex).applyMatrix3(normalMatrix)
        target.setXYZ(vertex, v.x, v.y, v.z)
      }
    }
    // Eyeballs (skinned to the eye joints) get the wet, glossy look in the avatar shader.
    const eyeBones = new Set(['Bip01_LEye', 'Bip01_REye'].map(name => rbIndex.get(name)).filter((index): index is number => index !== undefined))
    const eyeMask = new Float32Array(position.count)
    let eyes = 0
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      let weight = 0
      for (let slot = 0; slot < 4; slot += 1) if (eyeBones.has(skinIndex.getComponent(vertex, slot))) weight += skinWeight.getComponent(vertex, slot)
      eyeMask[vertex] = weight > 0.5 ? 1 : 0
      eyes += eyeMask[vertex]!
    }
    if (eyes > 0) geometry.setAttribute('avatarEye', new THREE.BufferAttribute(eyeMask, 1))
    geometry.morphAttributes = {}
    if (keptPos.length) geometry.morphAttributes.position = keptPos
    if (keptNormal.length) geometry.morphAttributes.normal = keptNormal
    geometry.morphTargetsRelative = true
    for (const [side, first] of [['R', 0], ['L', 2]] as const) {
      const lower = rbIndex.get(ROCKETBOX_BONE_MAP[`LowerArm${side}`]!)!
      spreadForearm(geometry, pos(posed[lower]!), pos(posed[rbIndex.get(ROCKETBOX_BONE_MAP[`Wrist${side}`]!)!]!), { lower, elbow: rbBones.length + first, fore: rbBones.length + first + 1 })
    }
    if (isHairCards(source)) combHairNormals(geometry, headCentre)
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    const mesh = new THREE.SkinnedMesh(geometry, source.material)
    mesh.name = source.name
    if (keptPos.length) {
      mesh.morphTargetDictionary = Object.fromEntries(keep.map((name, index) => [name, index]))
      mesh.morphTargetInfluences = new Array(keep.length).fill(0)
    }
    scene.add(mesh)
    built.push(mesh)
    mesh.updateMatrixWorld(true)
    mesh.bind(skeleton, new THREE.Matrix4())
  }

  // ---- scalp under the hair cards: matte painted hair in the shader, not oily skin ----
  const hairMesh = built.find(isHairCards)
  const headMesh = built.find(mesh => /^head$/i.test(mesh.name))
  if (hairMesh && headMesh) {
    const eyeJoints = new Set(rbBones.map((bone, index) => (/Eye/i.test(bone.name) ? index : -1)).filter(index => index >= 0))
    const hairIndex = hairMesh.geometry.getAttribute('skinIndex')
    const hairWeight = hairMesh.geometry.getAttribute('skinWeight')
    const isLash = (vertex: number) => {
      for (let slot = 0; slot < 4; slot += 1) if (hairWeight.getComponent(vertex, slot) > 0.05 && eyeJoints.has(hairIndex.getComponent(vertex, slot))) return true
      return false
    }
    markScalp(headMesh.geometry, hairMesh.geometry, 0.015 * k, 0.03 * k, isLash)
  }

  // ---- clips: rotation tracks of the template bones; Hips keeps its translation ----
  const hipsOffset = tBones.get('Hips')!.position.clone().sub(templateHipsLocal)
  const animations = templateClips.map(clip => {
    const tracks = clip.tracks
      .filter(track => track.name.endsWith('.quaternion') || track.name === 'Hips.position')
      .map(track => {
        const copy = track.clone()
        if (copy.name === 'Hips.position') {
          for (let i = 0; i < copy.values.length; i += 3) {
            copy.values[i] += hipsOffset.x
            copy.values[i + 1] += hipsOffset.y
            copy.values[i + 2] += hipsOffset.z
          }
        }
        return copy
      })
    return new THREE.AnimationClip(clip.name, clip.duration, tracks, clip.blendMode)
  })

  scene.userData[REALISTIC_RIG_KEY] = REALISTIC_RIG_VALUE
  scene.name = 'rocketbox-avatar'
  return { scene, animations }
}
