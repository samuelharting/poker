import * as THREE from 'three'
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createGltfLoader, loadGltf } from './gltfLoader'
import { versionedAssetUrl } from '@/lib/assetVersion'

/**
 * The basement dog's body: "Labrador Dog" by kenchoo (CC-BY 4.0,
 * assets-src/dog/labrador-kenchoo/LICENSE.md), built to
 * public/models/dog/dog.glb by scripts/build-room-dog.mjs.
 *
 * The model has no clips we use, so every frame is posed here from the
 * behaviour state (DogBrain in roomDog.ts): lying (asleep or looking up),
 * getting up, the little circle on the bed, lying back down, breathing and the
 * tail wag. The rig's paws are free bones (its Blender IK targets), so the
 * paws are placed first and the legs reach them with two-bone IK: paws stay
 * planted while the body rises and sinks.
 *
 * All poses are in model space: y up, +z toward the nose, one unit about
 * 0.18 m (DOG_MODEL_SCALE turns that into room units).
 */

export const DOG_MODEL_URL = '/models/dog/dog.glb'
/** Model units to room units (a lab about 1.05 m nose to rump, 0.57 m at the withers). */
export const DOG_MODEL_SCALE = 0.6
/** Where each paw stands, model units (left front, right front, left hind, right hind): the brain plans its steps from these. */
export const DOG_STANCE = [[0.3, 1.05], [-0.3, 1.05], [0.37, -1.25], [-0.37, -1.25]] as const
/** Model z that sits on the brain's dog position (about the middle of the body). */
export const BODY_CENTRE_Z = 0.15
const LOAD_TIMEOUT_MS = 20_000

/** The behaviour values the model reads (DogWorldPose in roomDog.ts fits). */
export interface DogModelPose {
  /** 0 lying, 1 standing, front and back end. */
  front: number
  rear: number
  /** Step phase (radians) and how much of the gait shows (0..1). */
  phase: number
  gait: number
  /** 0 head down asleep, 1 head up. */
  head: number
  /** Tail wag amount (0..1). */
  wag: number
  /** -1..1, the breath. */
  breath: number
  /** Play bow (0..1): chest down, front paws reaching forward, head up, tail up. */
  bow?: number
  /** Ears pricked (0..1). */
  ears?: number
  /** Head turn from the body's heading, radians (negative toward the room), lying with the head up. */
  gaze?: number
  /** Nose down to the blanket while it circles (0..1). */
  sniff?: number
  /** Spine curved into the turn it walks (-1..1, + toward its left). */
  bend?: number
  /** Per paw (left front, right front, left hind, right hind): 0 where it lies, 1 where it stands. Default: with the body. */
  paws?: readonly number[]
  /** Per paw, model units: offset sideways, offset forward, height off the blanket. */
  feet?: readonly number[]
  /** Eyelids (0 open, 1 shut): blinks and drowsiness (asleep shuts them anyway). */
  lids?: number
  /** Mouth open, panting (0..1). */
  pant?: number
  /** Ears trailing the head's own movement (radians). */
  earLag?: number
  /** Tail sweeping the blanket while lying (0..1). */
  thump?: number
  /** Dream twitches (0..1 pulses): the left ear flicks, the left front paw paddles. */
  flick?: number
  paddle?: number
  /** A sigh: one extra-deep breath (0..1). */
  sigh?: number
}

type LegName = 'frontL' | 'frontR' | 'backL' | 'backR'

interface Leg {
  side: number
  front: boolean
  /** Two-bone chain to the ankle/wrist, then (hind) the metatarsal to the paw. */
  upper: THREE.Bone
  lower: THREE.Bone
  foot: THREE.Bone | null
  /** The free paw bone (wrist/hock down) and its toes. */
  paw: THREE.Bone
  toes: THREE.Bone
  restPaw: THREE.Vector3
  restPawQuaternion: THREE.Quaternion
  /** Rest direction paw -> toes, model space. */
  restPawDir: THREE.Vector3
  /** Hind only: rest vector paw -> hock, model space. */
  restFootVector: THREE.Vector3
  /** Rest lengths (model units): upper joint to middle joint, middle joint to the end the IK reaches. */
  upperLength: number
  lowerLength: number
  /** Where the middle joint points at rest (model space, from the upper joint): the standing pole. */
  restPole: THREE.Vector3
}

export interface RoomDogModel {
  /** Placed at the dog's spot and heading by the caller. */
  root: THREE.Group
  mesh: THREE.SkinnedMesh
  materials: THREE.MeshPhysicalMaterial[]
  bones: Map<string, THREE.Bone>
  rest: Map<THREE.Bone, { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 }>
  legs: Record<LegName, Leg>
  /** Bones with a pose of their own, applied root to leaf. */
  posed: THREE.Bone[]
  modelRoot: THREE.Object3D
  dispose: () => void
}

/** Bone name as three gives it ("Ear1L_5") without the exporter's number. */
function boneKey(name: string) {
  return name.replace(/_\d+$/, '')
}

const REQUIRED_BONES = [
  'Body', 'Back', 'Torso', 'Torso2', 'Torso3', 'Neck1', 'Neck2', 'Neck3', 'Head', 'Neck3001', 'Neck3002',
  'Ear1L', 'Ear1R', 'Ear2L', 'Ear2R',
  'FrontUpperLegL', 'FrontLowerLegL', 'FrontUpperLegR', 'FrontLowerLegR',
  'BackLegL', 'BackUpperLegL', 'BackLowerLegL', 'BackLegR', 'BackUpperLegR', 'BackLowerLegR',
  'IKFrontLegL', 'FFL', 'IKFrontLegR', 'FFR', 'IKBackLegL', 'FFBL', 'IKBackLegR', 'FFBR',
  'Tail1', 'Tail2', 'Tail3', 'Tail4', 'Tail5', 'Tail6',
] as const

/** World height the dog lies on (set by roomDog.ts): the coat darkens where it meets it. */
export const DOG_GROUND = { value: 0 }

/**
 * Coat look for the basement light: the map's own colour, a soft warm sheen
 * along the silhouette (short fur catching the lamp), and a weak, broad
 * highlight instead of the export's full-strength plastic one.
 */
export function tuneDogMaterial(material: THREE.MeshPhysicalMaterial) {
  material.side = THREE.FrontSide
  material.metalness = 0
  material.metalnessMap = null
  material.roughness = 1
  // The basement light is warm orange: a slightly cool, paler multiplier keeps
  // the coat a cream-gold lab instead of an orange one. Over 1: the bed is in the room's
  // darkest corner, and at the map's own value the dog melted into the paneling.
  material.color.set('#eee9e6').multiplyScalar(1.55)
  material.specularIntensity = 0.25
  material.specularColor.set('#fff4e4')
  // Short fur: a soft, pale rim (sheen) rather than a hard highlight.
  material.sheen = 0.4
  material.sheenRoughness = 0.5
  material.sheenColor.set('#efe0c4')
  material.envMapIntensity = 1.2
  if (material.normalMap) material.normalScale.set(0.35, 0.35)
  // Form, contact and fur without a light or a texture: the back is paler, the belly and the insides
  // of the legs fall into shade, the coat darkens where it presses into the blanket, and the short
  // fur along the top edge catches a little of the lamp, so the shape lifts off the dark boards.
  // The coat itself is uneven: broad paler and redder patches, and fine streaks along the hair that
  // fade out before they can shimmer. Scaled by the coat colour, so the fade-in still works.
  material.onBeforeCompile = shader => {
    shader.uniforms.uDogGround = DOG_GROUND
    shader.fragmentShader = `uniform float uDogGround;
      float coatHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float coatNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(coatHash(i), coatHash(i + vec2(1.0, 0.0)), f.x), mix(coatHash(i + vec2(0.0, 1.0)), coatHash(i + 1.0), f.x), f.y);
      }
      ${shader.fragmentShader}`.replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `#include <emissivemap_fragment>
      {
        float coatUp = dot(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        float coatRim = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        float coatHeight = cameraPosition.y - (vec4(vViewPosition, 0.0) * viewMatrix).y - uDogGround;
        #ifdef USE_MAP
          float coatPx = max(length(dFdx(vMapUv)), length(dFdy(vMapUv)));
          float coatPatch = coatNoise(vMapUv * 11.0) * 0.6 + coatNoise(vMapUv * 27.0 + 7.0) * 0.4;
          float coatHair = mix(coatNoise(vMapUv * vec2(420.0, 90.0)), 0.5, smoothstep(0.0012, 0.004, coatPx));
          diffuseColor.rgb *= mix(vec3(0.8, 0.7, 0.58), vec3(1.42, 1.41, 1.4), coatPatch) * (0.86 + 0.28 * coatHair);
        #endif
        diffuseColor.rgb *= mix(0.5, 1.18, smoothstep(-0.55, 0.75, coatUp)) * mix(0.42, 1.0, smoothstep(-0.02, 0.2, coatHeight));
        totalEmissiveRadiance += diffuse * vec3(0.05, 0.036, 0.022) * coatRim * coatRim * smoothstep(-0.1, 0.8, coatUp);
      }`
    )
  }
  material.customProgramCacheKey = () => 'room-dog-coat-v2'
  material.needsUpdate = true
}

/** Builds the posable dog from a loaded glTF scene (the GLB's scene; tests parse the file). */
export function createRoomDogModel(scene: THREE.Object3D): RoomDogModel {
  const bones = new Map<string, THREE.Bone>()
  let mesh: THREE.SkinnedMesh | null = null
  const materials = new Set<THREE.MeshPhysicalMaterial>()
  scene.traverse(object => {
    if ((object as THREE.Bone).isBone) bones.set(boneKey(object.name), object as THREE.Bone)
    const asMesh = object as THREE.Mesh
    if (asMesh.isMesh) {
      if ((object as THREE.SkinnedMesh).isSkinnedMesh) mesh = object as THREE.SkinnedMesh
      // Posed bones reach far past the bind-pose bounds: never cull the dog.
      asMesh.frustumCulled = false
      asMesh.castShadow = false
      asMesh.receiveShadow = true
      const list = Array.isArray(asMesh.material) ? asMesh.material : [asMesh.material]
      for (const material of list) if ((material as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) materials.add(material as THREE.MeshPhysicalMaterial)
    }
  })
  if (!mesh) throw new Error('Room dog model: no skinned mesh')
  const missing = REQUIRED_BONES.filter(name => !bones.has(name))
  if (missing.length) throw new Error(`Room dog model: missing bones ${missing.join(', ')}`)
  materials.forEach(tuneDogMaterial)

  // The rig's spare root bone carries a few stray vertices under the floor: fold them away.
  const neutral = bones.get('neutral_bone') ?? bones.get('neutral')
  if (neutral) neutral.scale.setScalar(0.0001)

  const bone = (name: string) => bones.get(name)!
  const modelRoot = bone('Body').parent!
  const rest = new Map<THREE.Bone, { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 }>()
  for (const item of bones.values()) rest.set(item, { position: item.position.clone(), quaternion: item.quaternion.clone(), scale: item.scale.clone() })

  scene.updateMatrixWorld(true)
  const toModel = new THREE.Matrix4().copy(modelRoot.matrixWorld).invert()
  const modelPosition = (item: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(item.matrixWorld).applyMatrix4(toModel)
  const makeLeg = (front: boolean, side: number): Leg => {
    const s = side > 0 ? 'L' : 'R'
    const paw = bone(front ? `IKFrontLeg${s}` : `IKBackLeg${s}`)
    const toes = bone(front ? `FF${s}` : `FFB${s}`)
    const restPaw = modelPosition(paw)
    const leg: Leg = {
      side,
      front,
      upper: bone(front ? `FrontUpperLeg${s}` : `BackLeg${s}`),
      lower: bone(front ? `FrontLowerLeg${s}` : `BackUpperLeg${s}`),
      foot: front ? null : bone(`BackLowerLeg${s}`),
      paw,
      toes,
      restPaw,
      restPawQuaternion: paw.quaternion.clone(),
      restPawDir: modelPosition(toes).sub(restPaw).normalize(),
      restFootVector: front ? new THREE.Vector3() : modelPosition(bone(`BackLowerLeg${s}`)).sub(restPaw),
      upperLength: 0,
      lowerLength: 0,
      restPole: new THREE.Vector3(),
    }
    const end = front ? paw : bone(`BackLowerLeg${s}`)
    leg.upperLength = modelPosition(leg.upper).distanceTo(modelPosition(leg.lower))
    leg.lowerLength = modelPosition(leg.lower).distanceTo(modelPosition(end))
    leg.restPole.copy(modelPosition(leg.lower)).sub(modelPosition(leg.upper))
    if (paw.parent !== modelRoot) throw new Error('Room dog model: paw bones must hang off the rig root')
    return leg
  }
  const legs = { frontL: makeLeg(true, 1), frontR: makeLeg(true, -1), backL: makeLeg(false, 1), backR: makeLeg(false, -1) }

  const root = new THREE.Group()
  root.name = 'room-dog'
  const fit = new THREE.Group()
  fit.name = 'room-dog-fit'
  fit.scale.setScalar(DOG_MODEL_SCALE)
  fit.position.z = -BODY_CENTRE_Z * DOG_MODEL_SCALE
  fit.add(scene)
  root.add(fit)

  const posed = [...bones.values()]
  return {
    root,
    mesh: mesh as THREE.SkinnedMesh,
    materials: [...materials],
    bones,
    rest,
    legs,
    posed,
    modelRoot,
    dispose: () => {
      root.removeFromParent()
      scene.traverse(object => {
        const asMesh = object as THREE.Mesh
        if (!asMesh.isMesh) return
        asMesh.geometry.dispose()
        const list = Array.isArray(asMesh.material) ? asMesh.material : [asMesh.material]
        for (const material of list) {
          for (const value of Object.values(material)) if ((value as THREE.Texture)?.isTexture) (value as THREE.Texture).dispose()
          material.dispose()
        }
      })
      ;(mesh as THREE.SkinnedMesh | null)?.skeleton.dispose()
    },
  }
}

let sharedLoader: GLTFLoader | null = null

/** Loads and builds the dog. Rejects (never hangs) if the file is missing or broken. */
export async function loadRoomDogModel(url = DOG_MODEL_URL): Promise<RoomDogModel> {
  sharedLoader ??= createGltfLoader()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out loading ${url}`)), LOAD_TIMEOUT_MS)
  })
  try {
    const gltf = await Promise.race([loadGltf(sharedLoader, versionedAssetUrl(url)), timeout])
    return createRoomDogModel(gltf.scene)
  } finally {
    clearTimeout(timer)
  }
}

// ---------------------------------------------------------------------------
// Posing

function clamp01(value: number) {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function smooth(value: number) {
  const t = clamp01(value)
  return t * t * (3 - 2 * t)
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t
}

const X = new THREE.Vector3(1, 0, 0)
const Y = new THREE.Vector3(0, 1, 0)
const Z = new THREE.Vector3(0, 0, 1)
const tmpQ = new THREE.Quaternion()
const tmpQ2 = new THREE.Quaternion()
const parentQ = new THREE.Quaternion()
const unusedPosition = new THREE.Vector3()
const unusedScale = new THREE.Vector3()
const rootQ = new THREE.Quaternion()
const rootQInverse = new THREE.Quaternion()
const tmpV = new THREE.Vector3()
const tmpV2 = new THREE.Vector3()
const tmpV3 = new THREE.Vector3()
const axisWorld = new THREE.Vector3()
const toLocal = new THREE.Matrix4()

/** The bone turned last, its subtree's world matrices not yet brought up to date (see settle). */
let turned: THREE.Bone | null = null

/** Rotates `bone` about a model-space axis through its own joint (after its parents' pose). */
function turn(model: RoomDogModel, bone: THREE.Bone, axis: THREE.Vector3, angle: number) {
  if (angle === 0) return
  // (Turns of one bone in a row walk its subtree once, when the next bone is turned: a turn only reads its parent.)
  if (turned !== bone) settle()
  axisWorld.copy(axis).applyQuaternion(rootQ)
  bone.parent!.matrixWorld.decompose(unusedPosition, parentQ, unusedScale)
  // local delta = parent^-1 * world rotation * parent
  tmpQ.setFromAxisAngle(axisWorld, angle)
  tmpQ2.copy(parentQ).invert().multiply(tmpQ).multiply(parentQ)
  bone.quaternion.premultiply(tmpQ2)
  turned = bone
}

/** Brings the last turned bone and everything on it up to date. */
function settle() {
  turned?.updateMatrixWorld(true)
  turned = null
}

/** Turns `bone` so its length (its +y axis, as in every bone of this rig) points at `target` (world). */
function aim(bone: THREE.Bone, target: THREE.Vector3) {
  const origin = tmpV3.setFromMatrixPosition(bone.matrixWorld)
  const from = tmpV.setFromMatrixColumn(bone.matrixWorld, 1).normalize()
  const to = tmpV2.copy(target).sub(origin).normalize()
  if (from.lengthSq() === 0 || to.lengthSq() === 0) return
  tmpQ.setFromUnitVectors(from, to)
  // (Every turn leaves the world matrices current: no need to walk the parents again.)
  bone.parent!.matrixWorld.decompose(unusedPosition, parentQ, unusedScale)
  tmpQ2.copy(parentQ).invert().multiply(tmpQ).multiply(parentQ)
  bone.quaternion.premultiply(tmpQ2)
  bone.updateMatrixWorld(true)
}

const worldA = new THREE.Vector3()
const worldB = new THREE.Vector3()
const worldScale = new THREE.Vector3()
const worldT = new THREE.Vector3()
const worldPole = new THREE.Vector3()
const knee = new THREE.Vector3()
const dir = new THREE.Vector3()
const perp = new THREE.Vector3()

/**
 * Two-bone IK: `upper` and `lower` bend so the end joint `end` reaches
 * `target` (model space), the middle joint pushed toward `pole` (model space,
 * a direction from the upper joint).
 */
function reach(model: RoomDogModel, leg: Leg, target: THREE.Vector3, pole: THREE.Vector3, tuck = 1) {
  const { upper, lower } = leg
  const toWorld = model.modelRoot.matrixWorld
  const scale = worldScale.setFromMatrixScale(toWorld).x
  worldA.setFromMatrixPosition(upper.matrixWorld)
  worldB.setFromMatrixPosition(lower.matrixWorld)
  worldT.copy(target).applyMatrix4(toWorld)
  const a = leg.upperLength * scale
  const b = leg.lowerLength * scale * tuck
  lower.scale.y = tuck
  dir.copy(worldT).sub(worldA)
  const d = Math.max(Math.abs(a - b) + 1e-4, Math.min(a + b - 1e-4, dir.length()))
  dir.normalize()
  worldPole.copy(pole).applyQuaternion(rootQ)
  perp.copy(worldPole).addScaledVector(dir, -worldPole.dot(dir))
  if (perp.lengthSq() < 1e-8) perp.set(0, 1, 0)
  perp.normalize()
  const along = (a * a - b * b + d * d) / (2 * d)
  const up = Math.sqrt(Math.max(0, a * a - along * along))
  knee.copy(worldA).addScaledVector(dir, along).addScaledVector(perp, up)
  aim(upper, knee)
  aim(lower, worldT)
}

/** The lying pose's paw spots (model space), per leg; x is mirrored by side. */
const LIE = {
  /** How far the hips and the shoulders sink lying down, model units; hip to shoulder length. */
  dropRear: 1.6,
  dropFront: 1.04,
  hipToShoulder: 2.1,
  /** How far the rump and tail root sit behind the hip pivot (model units). */
  rumpBelowHip: 0.75,
  /** How far the hips roll onto their side. */
  hipRoll: 0.24,
  frontPaw: new THREE.Vector3(0.21, 0.13, 1.85),
  backPaw: new THREE.Vector3(0.62, 0.1, -0.85),
  /**
   * The rig has no knee: thigh and shin are one bone. Lying, that bone draws up to this share of its
   * length, so the haunch bunches up and the foot comes in beside the body, as a folded leg does.
   */
  tuck: 0.62,
  /** Hock lying on the bed behind the paw. */
  backFoot: new THREE.Vector3(0.05, 0.06, -0.44),
}

const pawTarget = new THREE.Vector3()
const pawTargets = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
const pawFolds = [0, 0, 0, 0]
const footTarget = new THREE.Vector3()
const pawDir = new THREE.Vector3()
const restPawWorld = new THREE.Vector3()
const pole = new THREE.Vector3()

/** Front pole: elbows point back. Hind pole: knees forward and out. */
const FRONT_POLE = new THREE.Vector3(0, -0.2, -1)
const SIDES = [1, -1] as const
const TAILS = ['Tail1', 'Tail2', 'Tail3', 'Tail4', 'Tail5', 'Tail6'] as const
/** The model's face morph that shuts both eyes. */
const EYES_SHUT = 1
/** Lying, each tail joint bends this much so the tail runs down off the rump and out flat along the blanket. */
const TAIL_LIE = [0.06, 0.05, 0.12, 0.12, 0, -0.1] as const
const BACK_POLE_LEFT = new THREE.Vector3(0.35, 0, 1)
const BACK_POLE_RIGHT = new THREE.Vector3(-0.35, 0, 1)

/**
 * Poses the dog for one frame. `time` drives only the small life on top
 * (breath, ear twitch, wag); everything else comes from `pose`.
 */
export function poseRoomDogModel(model: RoomDogModel, pose: DogModelPose, time: number, reducedMotion: boolean) {
  const { rest, legs } = model
  const bone = (name: string) => model.bones.get(name)!
  for (const item of model.posed) {
    const base = rest.get(item)!
    item.position.copy(base.position)
    item.quaternion.copy(base.quaternion)
    if (!item.name.startsWith('neutral')) item.scale.copy(base.scale)
  }
  model.root.updateMatrixWorld(true)
  model.modelRoot.getWorldQuaternion(rootQ)
  rootQInverse.copy(rootQ).invert()

  const front = clamp01(pose.front)
  const rear = clamp01(pose.rear)
  const lieFront = 1 - front
  const lieRear = 1 - rear
  const lying = Math.max(lieFront, lieRear)
  // Hips settle first when it lies down: they roll onto one side.
  const roll = LIE.hipRoll * smooth(lieRear * 1.4 - 0.4)

  // Body: down onto the bed, the chest a touch lower when only the front is down.
  const body = bone('Body')
  // The hips sink by their share, then the body pitches about the hips so the
  // shoulders sink by theirs: rear down first sits it up, front down first bows.
  const dropRear = LIE.dropRear * smooth(lieRear)
  const dropFront = LIE.dropFront * smooth(lieFront)
  // (Sitting, the rump lift below carries the shoulders up too: counted here, so the forelegs always reach the bed.)
  const pitch = dropFront >= dropRear
    ? Math.atan2(dropFront - dropRear, LIE.hipToShoulder)
    : Math.asin((dropFront - dropRear) / (LIE.hipToShoulder + LIE.rumpBelowHip))
  body.position.y -= dropRear
  // Standing with soft joints, never on locked legs; the weight drifts from side to side.
  const standing = Math.min(front, rear)
  const drift = reducedMotion ? 0 : standing * (1 - pose.gait) * (0.6 * Math.sin(time * 0.83) + 0.4 * Math.sin(time * 1.37 + 1))
  body.position.y -= 0.045 * standing
  body.position.x += drift * 0.035 + Math.sin(pose.phase) * 0.03 * pose.gait
  // Sitting up (nose up) swings the rump down about the hips: it sits on the bed, not in it.
  body.position.y += Math.max(0, -Math.sin(pitch)) * LIE.rumpBelowHip
  body.position.y += Math.sin(pose.phase * 2) * 0.018 * pose.gait
  body.updateMatrixWorld(true)
  turn(model, bone('Back'), X, pitch)
  turn(model, bone('Back'), Z, roll + Math.sin(pose.phase + 0.4) * 0.045 * pose.gait + drift * 0.02)
  // The chest stays upright (sphinx) while the hips lie on their side.
  const gaze = (pose.gaze ?? 0) * pose.head
  const bend = pose.bend ?? 0
  turn(model, bone('Torso'), Z, -roll * 0.7 - Math.sin(pose.phase + 0.4) * 0.05 * pose.gait)
  turn(model, bone('Torso'), Y, bend * 0.14)
  turn(model, bone('Torso2'), Y, bend * 0.14)

  // Breath: the ribcage swells (slower and deeper asleep); a sigh fills it once, deep.
  const breath = pose.breath * (reducedMotion ? 0.7 : 1)
  const sigh = reducedMotion ? 0 : pose.sigh ?? 0
  const chest = bone('Torso2')
  const swell = 1 + breath * (0.012 + 0.03 * lying) + sigh * 0.035
  chest.scale.set(swell, 1, swell)
  const belly = 1 + breath * (0.008 + 0.026 * lying)
  bone('Torso').scale.set(belly, 1, belly)

  // Neck and head. Lying asleep: chin down on the forepaws, turned a little to the room.
  const asleep = lying * (1 - pose.head)
  const look = pose.head * lying
  const ears = clamp01(pose.ears ?? 0)
  const bow = clamp01(pose.bow ?? 0)
  // Pricked and lying with the head up: the head carries a little higher and cocks a touch.
  const alert = ears * look
  const neckDown = -0.06 * look - 0.08 * alert
  const sniff = clamp01(pose.sniff ?? 0)
  // Panting: the jaw drops and flutters. Otherwise the mouth is shut (the model's own is open).
  // (Before the neck turns, so it always swings on the head's own hinge.)
  const pant = clamp01(pose.pant ?? 0) * (1 - asleep)
  // (The tongue and lower lip draw in as it shuts: closed by the angle alone they come out through the muzzle.)
  bone('Neck3002').scale.setScalar(1 - 0.6 * (1 - pant))
  turn(model, bone('Neck3001'), X, -0.16 * (1 - pant) - (reducedMotion ? 0 : 0.05 * pant * (1 + Math.sin(time * 19))))
  // Sitting up, the head stays level while the back tips. The neck rides the breath, and nods with the steps.
  const level = Math.max(0, -pitch) * pose.head
  turn(model, bone('Torso3'), X, 0.86 * asleep + neckDown * 0.5 - breath * 0.012 * lying + 0.2 * sniff)
  turn(model, bone('Torso3'), Y, bend * 0.1 + gaze * 0.12)
  turn(model, bone('Neck1'), X, 1.12 * asleep + neckDown * 0.6 - 0.3 * bow + 0.38 * sniff + level * 0.45 + Math.sin(pose.phase * 2 + 0.6) * 0.035 * pose.gait)
  turn(model, bone('Neck1'), Y, bend * 0.16 + gaze * 0.2)
  turn(model, bone('Neck2'), X, neckDown * 0.1 + 0.1 * lying + 0.12 * sniff)
  turn(model, bone('Neck2'), Y, bend * 0.14 + gaze * 0.26)
  // The last neck joint carries skull, jaw and ears together: every turn of the head is made here (turning
  // the skull bone alone would pull it off its jaw and ears). Asleep it brings the head back level, so the
  // chin lies along the forepaws.
  turn(model, bone('Neck3'), X, -2.05 * asleep + 0.06 * look - 0.18 * bow + level * 0.35)
  turn(model, bone('Neck3'), Y, -0.22 * asleep + gaze * 0.42 + bend * 0.1)
  // The head cocks a touch into a turn, and a little when something has its attention.
  turn(model, bone('Neck3'), Z, -0.06 * asleep - gaze * 0.07 + 0.07 * alert)

  // Eyes: shut asleep, open as the head starts to lift; blinks and heavy lids come from the brain.
  const lids = model.mesh.morphTargetInfluences
  if (lids && lids.length > EYES_SHUT) lids[EYES_SHUT] = Math.max(smooth(asleep * 1.7 - 0.6), clamp01(pose.lids ?? 0))

  // Ears: soft flaps that trail the head; pricked, they lift a little at the base and come forward.
  // Asleep, the left one flicks now and then (a dream, a fly).
  const flick = reducedMotion ? 0 : pose.flick ?? 0
  const earLag = pose.earLag ?? 0
  for (const side of SIDES) {
    const s = side > 0 ? 'L' : 'R'
    const flap = side > 0 ? flick * (0.3 + 0.14 * Math.sin(time * 38)) : 0
    turn(model, bone(`Ear1${s}`), Z, side * (0.05 * ears + flap))
    turn(model, bone(`Ear1${s}`), X, -0.1 * ears + earLag)
    turn(model, bone(`Ear2${s}`), X, earLag * 0.8)
  }

  // Legs: paws first (free bones on the rig root), then the legs reach them.
  const paddle = reducedMotion ? 0 : (pose.paddle ?? 0) * lieFront
  settle()
  let dip = 0
  for (let legIndex = 0; legIndex < 4; legIndex += 1) {
    const leg = legIndex === 0 ? legs.frontL : legIndex === 1 ? legs.frontR : legIndex === 2 ? legs.backL : legs.backR
    const down = leg.front ? lieFront : lieRear
    const fold = smooth(down)
    // The paw has its own way between lying and standing: it is lifted over in one step, not dragged with the body.
    const pawFold = pose.paws ? 1 - clamp01(pose.paws[legIndex]!) : fold
    const lie = leg.front ? LIE.frontPaw : LIE.backPaw
    const lieZ = leg.front ? lie.z + (leg.side > 0 ? 0.08 : -0.06) : lie.z + (leg.side > 0 ? -0.05 : 0.06)
    pawTarget.set(lerp(leg.restPaw.x, leg.side * lie.x, pawFold), lerp(leg.restPaw.y, lie.y, pawFold), lerp(leg.restPaw.z, lieZ, pawFold))
    if (pose.feet) {
      pawTarget.x += pose.feet[legIndex * 3]!
      pawTarget.z += pose.feet[legIndex * 3 + 1]!
      pawTarget.y += pose.feet[legIndex * 3 + 2]!
    }
    // A dream: the left front paw paddles a few small strokes.
    if (leg.front && leg.side > 0 && paddle > 0) {
      const stroke = Math.sin(time * 12.5)
      pawTarget.z += stroke * 0.07 * paddle
      pawTarget.y += Math.max(0, stroke) * 0.04 * paddle
    }
    pawTargets[legIndex]!.copy(pawTarget)
    pawFolds[legIndex] = pawFold
    // A foreleg at full stretch: the shoulders dip so it still reaches its paw (never a leg pulled out of its foot).
    if (leg.front) {
      const shoulder = tmpV3.setFromMatrixPosition(leg.upper.matrixWorld)
      model.modelRoot.worldToLocal(shoulder)
      const length = (leg.upperLength + leg.lowerLength) * 0.985
      const out = Math.min(length, Math.hypot(shoulder.x - pawTarget.x, shoulder.z - pawTarget.z))
      dip = Math.max(dip, shoulder.y - pawTarget.y - Math.sqrt(length * length - out * out))
    }
    if (legIndex === 1 && dip > 0) turn(model, bone('Back'), X, Math.asin(Math.min(0.3, dip / LIE.hipToShoulder)))
  }
  settle()
  for (let legIndex = 0; legIndex < 4; legIndex += 1) {
    const leg = legIndex === 0 ? legs.frontL : legIndex === 1 ? legs.frontR : legIndex === 2 ? legs.backL : legs.backR
    const fold = smooth(leg.front ? lieFront : lieRear)
    const pawFold = pawFolds[legIndex]!
    const lift = pose.feet ? pose.feet[legIndex * 3 + 2]! : 0
    pawTarget.copy(pawTargets[legIndex]!)
    // Paw orientation: flat and pointing forward when lying.
    pawDir.copy(leg.restPawDir).lerp(leg.front ? tmpV.set(0, -0.5, 1).normalize() : tmpV.set(leg.side * 0.25, -0.05, 1).normalize(), pawFold).normalize()
    // Off the blanket the paw hangs, toes down.
    if (lift > 0) pawDir.y -= lift * 2.2
    pawDir.normalize()
    tmpQ.setFromUnitVectors(leg.restPawDir, pawDir)
    leg.paw.quaternion.copy(leg.restPawQuaternion).premultiply(tmpQ)
    leg.paw.position.copy(pawTarget)
    leg.paw.updateMatrixWorld(true)
    if (leg.front) {
      reach(model, leg, pawTarget, pole.copy(leg.restPole).lerp(FRONT_POLE, fold))
    } else {
      // Hock: above and behind the paw standing, flat on the bed lying.
      footTarget.copy(leg.restFootVector)
      tmpV.copy(LIE.backFoot)
      tmpV.x *= leg.side
      footTarget.lerp(tmpV, fold).add(pawTarget)
      const foot = leg.foot!
      reach(model, leg, footTarget, pole.copy(leg.restPole).lerp(leg.side > 0 ? BACK_POLE_LEFT : BACK_POLE_RIGHT, fold), lerp(1, LIE.tuck, fold))
      restPawWorld.copy(pawTarget).applyMatrix4(model.modelRoot.matrixWorld)
      aim(foot, restPawWorld)
    }
  }

  // Tail: curled along the bed lying, held out and wagging standing, sweeping the
  // blanket when it is pleased lying down, up in the bow.
  const thump = reducedMotion ? 0 : (pose.thump ?? 0) * lying
  for (let index = 0; index < TAILS.length; index += 1) {
    const tail = bone(TAILS[index]!)
    const share = index / (TAILS.length - 1)
    // The swing starts at the root and runs out to the tip, like a whip, not a windscreen wiper.
    // Walking it swings with the hips; standing or lying awake it stirs; asleep only the last joints do, rarely.
    const lag = share * 1.5
    const wag = reducedMotion ? 0
      : pose.wag * Math.sin(time * 11 - lag) * 0.2
        + pose.gait * Math.sin(pose.phase - 0.5 - lag) * 0.1
        + standing * 0.05 * Math.sin(time * 1.3 - lag * 1.4)
        + thump * Math.sin(time * 8.4 - lag) * 0.32
        + look * share * 0.07 * Math.sin(time * 1.1 - lag) * (0.5 + 0.5 * Math.sin(time * 0.37))
        + asleep * share * share * 0.16 * Math.sin(time * 0.8) * Math.max(0, Math.sin(time * 0.29))
    turn(model, tail, X, lying * TAIL_LIE[index]! + bow * (index === 0 ? 0.3 : 0.05) - standing * (1 - bow) * (index === 0 ? 0.22 : 0.04))
    turn(model, tail, Y, lying * (0.22 + share * 0.16) - bend * 0.08 + wag * (0.5 + share * 0.5) * (index < 3 ? 1 : 0.6))
  }
  settle()
}
