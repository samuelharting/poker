import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js'
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js'
import { DeferredPmrem } from './deferredPmrem'
import { startCompile, startOverrideCompile, type CompileQueue } from './shaderWarmup'

// ---------------------------------------------------------------------------
// Environment (image-based lighting)

/** Which procedural environment a theme reflects. */
export type EnvironmentKind = 'room' | 'basement'

/**
 * Basement probe, in linear HDR radiance (multiplied by the theme's
 * environmentIntensity). The probe sits at face height over the table centre:
 * a dark wood-panelled room, a felt pool lit by the bulb below, a warm ceiling
 * pool around the bulb, the bare bulb itself (where the visible prop hangs, so
 * chips, cards and the rail reflect the bulb you can see), and a broad dim
 * warm panel on the camera side that soft-fills the opponents' faces.
 */
export const BASEMENT_ENV = {
  wall: [0.22, 0.14, 0.085],
  floor: [0.075, 0.05, 0.032],
  ceiling: [0.09, 0.066, 0.046],
  ceilingPool: [0.62, 0.4, 0.21],
  // Desaturated: a saturated green disc here tinted the ceiling and every
  // downward-facing surface (chins, jaw shadows) teal through the irradiance.
  felt: [0.1, 0.15, 0.1],
  /** Bare bulb radiance (HDR) and its soft halo. */
  bulb: [42, 27, 14],
  bulbHalo: [2.2, 1.45, 0.76],
  /** Bulb direction from the probe: the themed bulb prop hangs at (0, 4.5, -3.2). */
  bulbPosition: [0, 3.1, -3.2],
  /** Camera-side face fill (the rest of the lit basement behind the hero). */
  frontFill: [0.5, 0.36, 0.24],
  /** Faint cool and warm side cards (fridge glow left, lamp-lit wall right). */
  sideCool: [0.09, 0.115, 0.14],
  sideWarm: [0.24, 0.15, 0.085],
  /**
   * The wall TV (roomTv.ts, world (3.0, 5.25, -9.45)) and the HOME GAME neon
   * (world (-3.1, 5.25, back wall)), as the probe sees them on its back wall: a
   * cool screen rectangle and a hot orange strip, so the varnish, the waxed
   * rail, chips and glasses reflect the lights that are really in the room.
   */
  tv: [0.3, 0.36, 0.52],
  tvPosition: [3.0, 3.85, -7.9],
  tvSize: [3.6, 2.0],
  neon: [3.2, 1.15, 0.32],
  neonPosition: [-3.1, 3.85, -7.9],
  neonSize: [3.0, 0.32],
} as const

/** Blur of the PMREM source (all kinds use the same cube size, so a swap never recompiles a shader). */
const ENV_SIGMA = 0.035

function basicMaterial(rgb: readonly number[], side: THREE.Side = THREE.FrontSide) {
  const material = new THREE.MeshBasicMaterial({ side, fog: false, toneMapped: false })
  material.color.setRGB(rgb[0]!, rgb[1]!, rgb[2]!, THREE.LinearSRGBColorSpace)
  return material
}

function createBasementEnvironment(): THREE.Scene {
  const env = BASEMENT_ENV
  const scene = new THREE.Scene()
  scene.background = new THREE.Color().setRGB(env.wall[0], env.wall[1], env.wall[2], THREE.LinearSRGBColorSpace)
  const add = (geometry: THREE.BufferGeometry, rgb: readonly number[], side?: THREE.Side) => {
    const mesh = new THREE.Mesh(geometry, basicMaterial(rgb, side))
    scene.add(mesh)
    return mesh
  }
  // Room shell: floor 1.4 below the probe, ceiling 3.2 above, walls 8 away.
  const room = add(new THREE.BoxGeometry(16, 4.6, 16), env.wall, THREE.BackSide)
  room.position.y = 0.9
  const floor = add(new THREE.PlaneGeometry(15.9, 15.9), env.floor)
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -1.39
  const ceiling = add(new THREE.PlaneGeometry(15.9, 15.9), env.ceiling)
  ceiling.rotation.x = Math.PI / 2
  ceiling.position.y = 3.19
  const [bx, by, bz] = env.bulbPosition
  const pool = add(new THREE.CircleGeometry(2.4, 32), env.ceilingPool)
  pool.rotation.x = Math.PI / 2
  pool.position.set(bx, 3.18, bz)
  // The felt under the bulb: the brightest broad surface below the probe.
  const felt = add(new THREE.CircleGeometry(4.2, 40), env.felt)
  felt.rotation.x = -Math.PI / 2
  felt.position.y = -1.0
  // The halo wraps the bulb: it writes no depth and draws first, so the bulb shows through it.
  const halo = add(new THREE.SphereGeometry(0.7, 16, 12), env.bulbHalo)
  halo.position.set(bx, by, bz)
  ;(halo.material as THREE.Material).depthWrite = false
  halo.renderOrder = 1
  const bulb = add(new THREE.SphereGeometry(0.16, 16, 12), env.bulb)
  bulb.position.set(bx, by, bz)
  bulb.renderOrder = 2
  const front = add(new THREE.PlaneGeometry(9, 3.4), env.frontFill)
  front.position.set(0, 0.9, 7.9)
  front.rotation.y = Math.PI
  const left = add(new THREE.PlaneGeometry(4, 2.6), env.sideCool)
  left.position.set(-7.9, 0.4, 2)
  left.rotation.y = Math.PI / 2
  const right = add(new THREE.PlaneGeometry(5, 2.2), env.sideWarm)
  right.position.set(7.9, 1.2, -1.5)
  right.rotation.y = -Math.PI / 2
  const tv = add(new THREE.PlaneGeometry(env.tvSize[0], env.tvSize[1]), env.tv)
  tv.position.set(env.tvPosition[0], env.tvPosition[1], env.tvPosition[2])
  const neon = add(new THREE.PlaneGeometry(env.neonSize[0], env.neonSize[1]), env.neon)
  neon.position.set(env.neonPosition[0], env.neonPosition[1], env.neonPosition[2])
  return scene
}

function disposeEnvironmentScene(scene: THREE.Scene) {
  scene.traverse(object => {
    const mesh = object as THREE.Mesh
    mesh.geometry?.dispose()
    const material = mesh.material as THREE.Material | undefined
    material?.dispose()
  })
}

export interface EnvironmentLibrary {
  kind: EnvironmentKind
  /** Points scene.environment at `kind`, baking its PMREM on first use (a few ms, cached). */
  use: (kind: EnvironmentKind) => void
  /** Bakes the maps whose shaders are linked (`force`: all of them, now). True when none is outstanding. */
  poll: (now: number, force?: boolean) => boolean
  dispose: () => void
}

/**
 * Image-based lighting without an HDRI: three's generic RoomEnvironment for the
 * lounge-style themes and a procedural basement that matches the real room.
 * Every map is baked at the same PMREM size, so swapping one for another only
 * changes a texture uniform (no shader recompiles).
 *
 * `initial` is the map baked up front (a bake is a few hundred blocking
 * milliseconds): pass the one the room will open with, so the other is only
 * baked if the player switches to a theme that uses it. `deferred`: the maps are
 * baked by `poll` once their shaders have linked in the background (the caller
 * polls every frame and draws nothing before the first is in).
 */
export function applyEnvironmentLighting(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  initial: EnvironmentKind = 'room',
  deferred = false
): EnvironmentLibrary {
  const maps = new Map<EnvironmentKind, DeferredPmrem>()
  const begin = (kind: EnvironmentKind) => {
    const source = kind === 'basement' ? createBasementEnvironment() : new RoomEnvironment()
    return new DeferredPmrem(renderer, { scene: source, sigma: ENV_SIGMA, done: () => disposeEnvironmentScene(source) })
  }
  const library: EnvironmentLibrary = {
    kind: 'room',
    use(kind) {
      let map = maps.get(kind)
      if (!map) {
        try {
          map = begin(kind)
        } catch (error) {
          console.warn(`Environment '${kind}' could not be baked; keeping the current one.`, error)
          return
        }
        maps.set(kind, map)
        if (!deferred) map.poll(0, true)
      }
      library.kind = kind
      // A map still linking takes over once it is in (the first one is only waited for: see `poll`).
      if (map.baked || !scene.environment) scene.environment = map.target.texture
    },
    poll(now, force = false) {
      let ready = true
      for (const [kind, map] of maps) {
        if (!map.poll(now, force)) ready = false
        else if (kind === library.kind && scene.environment !== map.target.texture) scene.environment = map.target.texture
      }
      return ready
    },
    dispose() {
      maps.forEach(map => map.dispose())
      maps.clear()
    },
  }
  library.use(initial)
  // Shaders are compiled against whichever map is set: never leave it empty.
  if (!scene.environment && initial !== 'room') library.use('room')
  scene.environmentIntensity = 0.3
  return library
}

// ---------------------------------------------------------------------------
// Per-theme render profile (everything the theme data does not carry)

export interface RenderProfile {
  environment: EnvironmentKind
  /** renderer.toneMappingExposure (ACES). */
  exposure: number
  grade: GradeSettings
  /** Warm bulb spill on the back wall (StageLights.wash intensity), 0 = off. */
  wash: number
  /** Anamorphic streak strength on the brightest sources (top tier only), 0 = off. */
  streak: number
  /** Edge chromatic aberration + distortion, 0..1 (top tier only). */
  edges: number
}

/**
 * Basement: brighter exposure (the room is dim), warm-neutral shadows. The
 * blacks sit almost on the floor and the S-curve is firm: lifted blacks and a
 * soft curve were what made the frame read as a flat game render.
 */
export const BASEMENT_EXPOSURE = 1.22
export const BASEMENT_GRADE: Readonly<GradeSettings> = {
  lift: 0.006,
  contrast: 0.32,
  warmth: 0.03,
  shadowTint: '#dcdcd6',
}
/** The bare bulb's spill on the panelled back wall, posters and dartboard (low: the table is the brightest thing). */
export const BASEMENT_WASH_INTENSITY = 5
/** Range of the wash light (the back wall is ~2.5 away, the felt's far edge ~6.3). */
export const WASH_DISTANCE = 5.5
export const BASEMENT_STREAK = 0.16

export function getRenderProfile(themeId: string | null | undefined): RenderProfile {
  if (themeId === 'basement') {
    return { environment: 'basement', exposure: BASEMENT_EXPOSURE, grade: BASEMENT_GRADE, wash: BASEMENT_WASH_INTENSITY, streak: BASEMENT_STREAK, edges: 1 }
  }
  return { environment: 'room', exposure: 1.0, grade: DEFAULT_GRADE, wash: 0, streak: 0, edges: 0 }
}

/** Applies a theme's render profile: uniforms and a texture swap only, never a recompile. */
export function applyRenderProfile(
  themeId: string | null | undefined,
  renderer: THREE.WebGLRenderer,
  environment: EnvironmentLibrary,
  postFx: PostFx | null,
  lights?: Pick<StageLights, 'wash'> | null
) {
  const profile = getRenderProfile(themeId)
  renderer.toneMappingExposure = profile.exposure
  environment.use(profile.environment)
  postFx?.setGrade(profile.grade)
  postFx?.setLens({ streak: profile.streak, edges: profile.edges })
  if (lights) lights.wash.intensity = profile.wash
}

// ---------------------------------------------------------------------------
// Key light shadow

/** Key shadow map size per quality tier (0 = top). */
export const KEY_SHADOW_MAP_SIZE = [2048, 1024, 1024, 512] as const
/** PCF blur radius in texels at 2048; scaled with the map so the world-space softness stays put (~0.02 units). */
export const KEY_SHADOW_RADIUS_2048 = 3
export const KEY_SHADOW_BIAS = -0.00015
/** World units along the normal: small, so 0.04-tall chips and flat cards still meet their shadows. */
export const KEY_SHADOW_NORMAL_BIAS = 0.008
/** Shadow frustum = 0.92 of the spot cone: still covers the outer seats (x = +-5.3). */
export const KEY_SHADOW_FOCUS = 0.92
/** Key spot cone (radians) and penumbra: about a 4.6-unit pool from 11 units up. */
export const KEY_CONE_ANGLE = 0.4
export const KEY_CONE_PENUMBRA = 1

/** Resizes the key shadow map for a quality tier (the map is reallocated on the next shadow pass). */
export function setKeyShadowQuality(key: THREE.SpotLight, quality: RenderQuality) {
  const size = KEY_SHADOW_MAP_SIZE[quality]
  key.shadow.radius = KEY_SHADOW_RADIUS_2048 * (size / 2048)
  // Bigger texels need a proportionally bigger normal offset to stay acne-free.
  key.shadow.normalBias = KEY_SHADOW_NORMAL_BIAS * (2048 / size)
  if (key.shadow.mapSize.x === size && key.shadow.mapSize.y === size) return false
  key.shadow.mapSize.set(size, size)
  if (key.shadow.map) {
    key.shadow.map.dispose()
    key.shadow.map = null
  }
  return true
}

export interface StageLights {
  key: THREE.SpotLight
  fill: THREE.HemisphereLight
  rimLeft: THREE.SpotLight
  rimRight: THREE.SpotLight
  bounce: THREE.PointLight
  /** Warm pool that swells on a winner or an all-in. */
  accent: THREE.PointLight
  /** Soft warm fill from behind the camera so the near rail and hands never go muddy. */
  front: THREE.PointLight
  /** Warm bulb spill on the back wall (themes set it through their render profile; 0 elsewhere). */
  wash: THREE.PointLight
  /** Where the key sits with no sway (see applyKeySway). */
  keyBase: THREE.Vector3
}

/**
 * Key-light motion per unit of bulb sway. The key spot hangs ~11 units up (far
 * above the 4.5-high bulb prop), so it needs a bigger swing for the same tilt
 * of light; 4x the bulb's ~0.022 swing tilts the light ~0.008 rad, enough for
 * the shadows of heads and arms to breathe by a few millimetres.
 */
export const KEY_SWAY_FOLLOW = 4

/**
 * Moves the key with the swaying bulb (offset in world units on x/z, already
 * scaled by the caller's gain). Call only on frames that also refresh the
 * shadow map, so light and shadow stay in lock-step and the budget is unchanged.
 */
export function applyKeySway(lights: Pick<StageLights, 'key' | 'keyBase'>, offsetX: number, offsetZ: number) {
  const x = Number.isFinite(offsetX) ? offsetX : 0
  const z = Number.isFinite(offsetZ) ? offsetZ : 0
  lights.key.position.set(lights.keyBase.x + x, lights.keyBase.y, lights.keyBase.z + z)
}

/**
 * Key/fill/rim stage lighting: one warm soft-shadow spot over the felt, a dim
 * sky fill, two cool rims behind the far seats to cut characters out of the
 * dark room, and a green bounce off the felt onto faces.
 */
export function createStageLights(scene: THREE.Scene, options: { baked?: boolean } = {}): StageLights {
  // The baked room (bakedRoom.ts, weak tiers) carries the room's light in a lightmap: only the
  // sky fill, the key (no shadow) and the camera-side front fill are added, for the people,
  // cards and chips. The rest are still made (theme and effect code tune them) but never added,
  // so no lit program pays for them.
  const add = (...objects: THREE.Object3D[]) => {
    if (!options.baked) scene.add(...objects)
  }
  const fill = new THREE.HemisphereLight('#b9d8ff', '#1a0f08', 0.34)
  scene.add(fill)

  // Hot enough to pool light on the felt, not so hot that chips, cards and
  // brass clip to white under it (the front fill lifts the near side instead).
  // A narrow cone with a full penumbra: a pool on the felt that falls off over
  // the rail into a darker room (the old 0.6 cone lit the walls as evenly as the cloth).
  const key = new THREE.SpotLight('#ffe2b0', 88, 30, KEY_CONE_ANGLE, KEY_CONE_PENUMBRA, 1.6)
  key.position.set(0.6, 11, 2.4)
  key.target.position.set(0, 0.2, -0.2)
  key.castShadow = !options.baked
  key.shadow.mapSize.set(KEY_SHADOW_MAP_SIZE[0], KEY_SHADOW_MAP_SIZE[0])
  key.shadow.radius = KEY_SHADOW_RADIUS_2048
  key.shadow.bias = KEY_SHADOW_BIAS
  key.shadow.normalBias = KEY_SHADOW_NORMAL_BIAS
  key.shadow.focus = KEY_SHADOW_FOCUS
  // Tight depth range around the table (the key is ~11 units above the felt).
  key.shadow.camera.near = 5
  key.shadow.camera.far = 17
  scene.add(key, key.target)

  const rimLeft = new THREE.SpotLight('#7fb6ff', 74, 22, 0.7, 0.8, 1.5)
  rimLeft.position.set(-8, 6.2, -8.5)
  rimLeft.target.position.set(-1.5, 1.2, 0)
  add(rimLeft, rimLeft.target)

  const rimRight = new THREE.SpotLight('#ffb27f', 64, 22, 0.7, 0.8, 1.5)
  rimRight.position.set(8, 6.2, -8.5)
  rimRight.target.position.set(1.5, 1.2, 0)
  add(rimRight, rimRight.target)

  const bounce = new THREE.PointLight('#2fbf8a', 6, 9, 1.6)
  bounce.position.set(0, 1.2, 0)
  add(bounce)

  const accent = new THREE.PointLight('#ffcf73', 0, 12, 1.4)
  accent.position.set(0, 3.2, 0)
  add(accent)

  const front = new THREE.PointLight('#ffd9b0', 8, 11, 1.5)
  front.position.set(0, 3.4, 6.2)
  scene.add(front)

  // Sits just off the basement's back wall: lights the panelling, posters and
  // dartboard and the far players' hair; its range ends before the felt (no
  // unshadowed card wash, the key's shadows keep their shape).
  const wash = new THREE.PointLight('#ffc48a', 0, WASH_DISTANCE, 1.5)
  wash.position.set(0, 5.2, -7)
  add(wash)

  return { key, fill, rimLeft, rimRight, bounce, accent, front, wash, keyBase: key.position.clone() }
}

const VignetteShader = {
  name: 'PokerVignetteShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    strength: { value: 0.32 },
    softness: { value: 0.62 },
    warmth: { value: 0.06 },
    time: { value: 0 },
    /** 0 = off (lower tiers): edge-only chromatic aberration and lens distortion. */
    lensAmount: { value: 0 },
    lensDistortion: { value: 0.0008 },
    lensAberration: { value: 0.0008 },
    /** Horizontal streak buffer (StreakPass) and its strength; 0 skips the tap. */
    tStreak: { value: null as THREE.Texture | null },
    streakStrength: { value: 0 },
    streakTint: { value: new THREE.Vector3(0.85, 0.9, 1.15) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float strength;
    uniform float softness;
    uniform float warmth;
    uniform float time;
    uniform float lensAmount;
    uniform float lensDistortion;
    uniform float lensAberration;
    uniform sampler2D tStreak;
    uniform float streakStrength;
    uniform vec3 streakTint;
    varying vec2 vUv;
    float hash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    void main() {
      vec2 centered = vUv - vec2(0.5, 0.52);
      centered.x *= 1.15;
      float distanceFromCenter = length(centered);
      // Real-lens edges: the centre ~60% of the frame samples the exact texel
      // (cards and faces stay pixel-sharp); only the outer ring is pulled in a
      // hair and splits red/blue (green unshifted).
      vec2 lensOffset = vUv - 0.5;
      float lensEdge = lensAmount * smoothstep(0.4, 0.68, length(lensOffset * vec2(1.0, 0.75)));
      vec4 color;
      if (lensEdge > 0.0) {
        vec2 lensUv = vUv - lensOffset * lensEdge * lensDistortion * 4.0;
        vec2 split = lensOffset * lensEdge * lensAberration * 2.0;
        color = texture2D(tDiffuse, lensUv);
        color.r = texture2D(tDiffuse, lensUv - split).r;
        color.b = texture2D(tDiffuse, lensUv + split).b;
      } else {
        color = texture2D(tDiffuse, vUv);
      }
      if (streakStrength > 0.0) color.rgb += texture2D(tStreak, vUv).rgb * streakTint * streakStrength;
      float vignette = smoothstep(0.78, 0.78 - softness, distanceFromCenter);
      color.rgb *= mix(1.0 - strength, 1.0, vignette);
      color.rgb += vec3(warmth, warmth * 0.55, 0.0) * vignette * 0.12;
      // Split-tone grade: cool, slightly teal shadows and warm highlights, like a lit set.
      float luma = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
      color.rgb = mix(color.rgb, color.rgb * vec3(1.05, 1.0, 0.93), smoothstep(0.25, 1.1, luma));
      color.rgb += vec3(-0.002, 0.002, 0.004) * (1.0 - smoothstep(0.0, 0.25, luma));
      // Fine film grain (also dithers the dark gradients): strongest in the mids.
      float grain = hash(gl_FragCoord.xy + fract(time * 7.13) * 91.7) - 0.5;
      color.rgb *= 1.0 + grain * 0.03 * (0.5 + smoothstep(0.02, 0.4, luma));
      gl_FragColor = color;
    }
  `,
}

/**
 * Display-referred colour grade, folded into the OutputPass shader (after the
 * ACES tone map and the sRGB transfer), so it costs a few ALU ops and no extra
 * full-screen pass. The Lounge defaults are deliberately gentle; table themes
 * can retune them live with `PostFx.setGrade`.
 */
export interface GradeSettings {
  /** Lifted blacks: sRGB floor added to the darkest pixels (0.02 is about 5/255). */
  lift: number
  /** Filmic S-curve on luma, 0 = none. Colour ratios are kept, so it never shifts saturation. */
  contrast: number
  /** Warm push on the bright end (R up, B down), 0 = none. */
  warmth: number
  /** Cool tint of the lifted blacks (sRGB, roughly unit length). */
  shadowTint: THREE.ColorRepresentation
}

/** Lounge grade: slightly lifted blacks, a soft S-curve and a faint warm shoulder. */
export const GRADE_LIFT = 0.02
export const GRADE_CONTRAST = 0.16
export const GRADE_WARMTH = 0.03
export const GRADE_SHADOW_TINT = '#cfe6f2'
export const DEFAULT_GRADE: Readonly<GradeSettings> = {
  lift: GRADE_LIFT,
  contrast: GRADE_CONTRAST,
  warmth: GRADE_WARMTH,
  shadowTint: GRADE_SHADOW_TINT,
}

const GRADE_UNIFORMS_GLSL = /* glsl */ `
	uniform float gradeLift;
	uniform float gradeContrast;
	uniform float gradeWarmth;
	uniform vec3 gradeShadowTint;
`

const GRADE_GLSL = /* glsl */ `
			// Display grade (sRGB in, sRGB out). Contrast bends luma only; the
			// lift sits under it so shadows never go muddy or fully black.
			vec3 gradeColor = gl_FragColor.rgb;
			float gradeLuma = dot(gradeColor, vec3(0.2126, 0.7152, 0.0722));
			float gradeCurved = gradeLuma * gradeLuma * (3.0 - 2.0 * gradeLuma);
			gradeColor *= mix(1.0, gradeCurved / max(gradeLuma, 1e-3), gradeContrast * smoothstep(0.0, 0.04, gradeLuma));
			gradeColor = gradeColor * (1.0 - gradeLift) + gradeShadowTint * gradeLift;
			gradeColor *= mix(vec3(1.0), vec3(1.0 + gradeWarmth, 1.0, 1.0 - gradeWarmth * 1.4), smoothstep(0.45, 0.95, gradeLuma));
			gl_FragColor.rgb = clamp(gradeColor, 0.0, 1.0);
`

/** Patches the grade into three's OutputShader source (idempotent per source string). */
export function injectGrade(fragmentShader: string): string {
  if (fragmentShader.includes('gradeLift')) return fragmentShader
  return fragmentShader
    .replace('varying vec2 vUv;', `varying vec2 vUv;\n${GRADE_UNIFORMS_GLSL}`)
    .replace(/\}\s*$/, `${GRADE_GLSL}\n\t\t}`)
}

/**
 * Contrast-adaptive sharpening (after AMD's CAS) on the output pass's own read
 * of the frame, so card indices, chip edges, stitching and the neon read crisp
 * at 1x pixel ratio without a new pass or draw. It works on a max-channel
 * Reinhard-compressed copy of the HDR colour (so bright bulbs never ring) and
 * clamps to the 5-tap neighbourhood: no halos. 0 skips the four extra taps.
 */
export const SHARPEN_TOP = 0.45
/** Below the top tier FXAA runs after it and the pixel ratio drops: a touch less. */
export const SHARPEN_REDUCED = 0.3

const SHARPEN_UNIFORMS_GLSL = /* glsl */ `
	uniform float sharpenAmount;
	uniform vec2 sharpenTexel;
	vec3 sharpenCompress( vec3 c ) { return c / ( 1.0 + max( c.r, max( c.g, c.b ) ) ); }
	vec3 sharpenExpand( vec3 c ) { return c / max( 1.0 - max( c.r, max( c.g, c.b ) ), 1e-4 ); }
`

const SHARPEN_GLSL = /* glsl */ `gl_FragColor = texture2D( tDiffuse, vUv );
			if ( sharpenAmount > 0.0 ) {
				vec3 sc = sharpenCompress( max( gl_FragColor.rgb, 0.0 ) );
				vec3 sn = sharpenCompress( max( texture2D( tDiffuse, vUv + vec2( 0.0, sharpenTexel.y ) ).rgb, 0.0 ) );
				vec3 ss = sharpenCompress( max( texture2D( tDiffuse, vUv - vec2( 0.0, sharpenTexel.y ) ).rgb, 0.0 ) );
				vec3 se = sharpenCompress( max( texture2D( tDiffuse, vUv + vec2( sharpenTexel.x, 0.0 ) ).rgb, 0.0 ) );
				vec3 sw = sharpenCompress( max( texture2D( tDiffuse, vUv - vec2( sharpenTexel.x, 0.0 ) ).rgb, 0.0 ) );
				vec3 sMin = min( sc, min( min( sn, ss ), min( se, sw ) ) );
				vec3 sMax = max( sc, max( max( sn, ss ), max( se, sw ) ) );
				vec3 sAmp = sqrt( clamp( min( sMin, 1.0 - sMax ) / max( sMax, 1e-4 ), 0.0, 1.0 ) );
				vec3 sWeight = sAmp * ( -1.0 / mix( 8.0, 5.0, sharpenAmount ) );
				vec3 sharp = ( sc + ( sn + ss + se + sw ) * sWeight ) / ( 1.0 + 4.0 * sWeight );
				gl_FragColor.rgb = sharpenExpand( clamp( sharp, sMin, sMax ) );
			}`

/** Patches the sharpen into three's OutputShader source (idempotent per source string). */
export function injectSharpen(fragmentShader: string): string {
  if (fragmentShader.includes('sharpenAmount')) return fragmentShader
  return fragmentShader
    .replace('varying vec2 vUv;', `varying vec2 vUv;\n${SHARPEN_UNIFORMS_GLSL}`)
    .replace('gl_FragColor = texture2D( tDiffuse, vUv );', SHARPEN_GLSL)
}

// ---------------------------------------------------------------------------
// Contact shadows (ground-truth ambient occlusion)

/**
 * GTAO tuned for the table's scale (chips ~0.04 units tall, felt ~8 wide,
 * seated avatars ~1.5): a short world-space radius with samples bunched near
 * the pixel, so chips, cards, hands and arms on the rail get tight contact
 * shading and nothing halos across the room.
 */
export const AO_RADIUS = 0.22
export const AO_DISTANCE_EXPONENT = 1.6
/** View-space depth gap beyond which a sample no longer occludes (stops halos behind heads and hands). */
export const AO_THICKNESS = 0.2
export const AO_DISTANCE_FALLOFF = 1
export const AO_SCALE = 1
export const AO_SAMPLES = 16
/** Below 1 so faces and felt keep their brightness; AO only grounds contacts. */
export const AO_BLEND = 0.7
/** AO buffers never exceed one sample per CSS pixel (HiDPI screens get a cheaper AO, upsampled). */
export const AO_MAX_PIXEL_RATIO = 1
/**
 * ...and never more than about a 1400x900 window's worth of pixels: on a 1920x1080 or larger
 * canvas the soft contact shading is worked out at a lower resolution and upsampled (it is
 * blurred anyway), which takes the per-pixel cost of the AO off big windows.
 */
export const AO_MAX_PIXELS = 1_300_000

/** The AO buffers' scale against the drawing buffer for a canvas of this CSS size and pixel ratio. */
export function getAmbientOcclusionScale(width: number, height: number, pixelRatio: number, detail = 1) {
  const ratio = Math.max(pixelRatio, 1e-3)
  const pixels = Math.max(1, width * height * ratio * ratio)
  return Math.min(1, AO_MAX_PIXEL_RATIO / ratio, Math.sqrt(AO_MAX_PIXELS / pixels)) * THREE.MathUtils.clamp(detail, 0.25, 1)
}

const SKIP_SKELETON_UPDATE = () => {}
const OVERRIDE_CLEAR_COLOR = new THREE.Color()

function materialSkipsAmbientOcclusion(material: THREE.Material | undefined) {
  return !material
    || !material.depthWrite
    || !material.depthTest
    || !material.colorWrite
    || material.blending !== THREE.NormalBlending
    || material.alphaTest > 0
    || (material.transparent && material.opacity < 0.98)
}

function skipsAmbientOcclusion(object: THREE.Object3D) {
  if (object.userData.skipAmbientOcclusion) return true
  if ((object as THREE.Sprite).isSprite || (object as THREE.Points).isPoints || (object as THREE.Line).isLine) return true
  const mesh = object as THREE.Mesh
  if (!mesh.isMesh) return false
  const material = mesh.material
  if (!Array.isArray(material)) return materialSkipsAmbientOcclusion(material)
  for (const item of material) if (materialSkipsAmbientOcclusion(item)) return true
  return false
}

/**
 * GTAOPass that (1) leaves glows, haze, sprites, decals, glass and alpha-cut
 * cards out of its depth/normal buffer (it draws everything with one opaque
 * normal material, so they would stamp AO boxes), and (2) always restores the
 * scene's override material and visibility, even if a draw throws, so the
 * direct-render fallback can never inherit a normal-coloured scene.
 */
class ContactShadowPass extends GTAOPass {
  resolutionScale = 1
  /**
   * three re-poses every skeleton (bone matrices and the bone texture upload) once per
   * renderer.render call, so this pass's normal render did all of that a second time each
   * frame for bones the scene pass had just posed. True: the skeletons are left as they are.
   */
  reuseSkeletons = true
  private readonly skipped: THREE.Object3D[] = []
  private readonly held: THREE.Skeleton[] = []
  /**
   * One normal material per kind of mesh (plain, skinned, instanced, morphed).
   * With a single scene-wide override material three looks the program up again
   * every time the kind changes from one mesh to the next (hundreds of times a
   * frame); a material that only ever draws one kind keeps its program. Every
   * copy has the same parameters, so they share the override's linked programs.
   */
  private readonly normalMaterials = new Map<number, THREE.Material>()
  private readonly lentMeshes: THREE.Mesh[] = []
  private readonly lentMaterials: Array<THREE.Material | THREE.Material[]> = []

  private hiddenMaterial: THREE.Material | null = null

  /** What a mesh draws with in the normal render: its kind's material, or nothing where its own material is switched off. */
  private lendFor(mesh: THREE.Mesh): THREE.Material | THREE.Material[] {
    const own = mesh.material
    const normal = this.normalMaterialFor(mesh)
    if (!Array.isArray(own)) return own.visible ? normal : this.hidden()
    let allVisible = true
    for (const item of own) if (!item.visible) allVisible = false
    if (allVisible) return normal
    return own.map(item => (item.visible ? normal : this.hidden()))
  }

  private hidden(): THREE.Material {
    if (!this.hiddenMaterial) {
      this.hiddenMaterial = this.normalMaterial.clone()
      this.hiddenMaterial.visible = false
    }
    return this.hiddenMaterial
  }

  private normalMaterialFor(mesh: THREE.Mesh): THREE.Material {
    const instanced = mesh as unknown as THREE.InstancedMesh
    const morph = mesh.geometry?.morphAttributes
    const morphCount = morph ? (morph.position?.length ?? morph.normal?.length ?? morph.color?.length ?? 0) : 0
    let kind = morphCount << 7
    if ((mesh as unknown as THREE.SkinnedMesh).isSkinnedMesh) kind |= 1
    if (instanced.isInstancedMesh) {
      kind |= 2
      if (instanced.instanceColor) kind |= 4
      if (instanced.morphTexture) kind |= 8
    }
    if (morphCount > 0) {
      if (morph!.position) kind |= 16
      if (morph!.normal) kind |= 32
      if (morph!.color) kind |= 64
    }
    let material = this.normalMaterials.get(kind)
    if (!material) {
      material = this.normalMaterial.clone()
      this.normalMaterials.set(kind, material)
    }
    return material
  }

  /**
   * GTAOPass's scene draw, without the scene-wide override: render() has lent
   * every mesh its own kind's normal material already.
   */
  _renderOverride(renderer: THREE.WebGLRenderer, _override: THREE.Material, renderTarget: THREE.WebGLRenderTarget, clearColor: THREE.ColorRepresentation, clearAlpha: number) {
    const clearBefore = renderer.getClearColor(OVERRIDE_CLEAR_COLOR)
    const alphaBefore = renderer.getClearAlpha()
    const autoClear = renderer.autoClear
    renderer.setRenderTarget(renderTarget)
    renderer.autoClear = false
    renderer.setClearColor(clearColor)
    renderer.setClearAlpha(clearAlpha || 0)
    renderer.clear()
    try {
      renderer.render(this.scene, this.camera)
    } finally {
      renderer.autoClear = autoClear
      renderer.setClearColor(clearBefore)
      renderer.setClearAlpha(alphaBefore)
    }
  }

  /** GTAOPass walks the whole scene for points and lines here; render() has set those aside already. */
  _overrideVisibility() {}
  _restoreVisibility() {}

  override setSize(width: number, height: number) {
    super.setSize(
      Math.max(1, Math.round(width * this.resolutionScale)),
      Math.max(1, Math.round(height * this.resolutionScale))
    )
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean
  ) {
    const skipped = this.skipped
    const held = this.held
    const reuse = this.reuseSkeletons
    const lentMeshes = this.lentMeshes
    const lentMaterials = this.lentMaterials
    this.scene.traverseVisible(object => {
      if (skipsAmbientOcclusion(object)) {
        skipped.push(object)
        return
      }
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh) return
      if (reuse && (object as THREE.SkinnedMesh).isSkinnedMesh) {
        const skeleton = (object as THREE.SkinnedMesh).skeleton
        if (skeleton && !Object.prototype.hasOwnProperty.call(skeleton, 'update')) {
          skeleton.update = SKIP_SKELETON_UPDATE
          held.push(skeleton)
        }
      }
      lentMeshes.push(mesh)
      lentMaterials.push(mesh.material)
    })
    for (const object of skipped) object.visible = false
    for (const mesh of lentMeshes) mesh.material = this.lendFor(mesh)
    // The scene pass just before this one already brought every world matrix
    // up to date for this frame: do not walk the whole graph a second time.
    const autoUpdate = this.scene.matrixWorldAutoUpdate
    this.scene.matrixWorldAutoUpdate = false
    // The usual output copies the frame into the other buffer and multiplies
    // the AO onto the copy. The multiply works just as well on the frame where
    // it already is: one full-screen pass less, same pixels.
    const inPlace = this.output === GTAOPass.OUTPUT.Default
    this.needsSwap = !inPlace
    try {
      if (inPlace) this.output = GTAOPass.OUTPUT.Off
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive)
      if (inPlace) {
        this.blendMaterial.uniforms.intensity!.value = this.blendIntensity
        this.blendMaterial.uniforms.tDiffuse!.value = this.pdRenderTarget.texture
        ;(this as unknown as { _renderPass: (renderer: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget) => void })
          ._renderPass(renderer, this.blendMaterial, readBuffer)
      }
    } finally {
      if (inPlace) this.output = GTAOPass.OUTPUT.Default
      this.scene.matrixWorldAutoUpdate = autoUpdate
      this.scene.overrideMaterial = null
      for (let index = 0; index < lentMeshes.length; index += 1) lentMeshes[index]!.material = lentMaterials[index]!
      lentMeshes.length = 0
      lentMaterials.length = 0
      for (const object of skipped) object.visible = true
      skipped.length = 0
      // Back to the prototype's update for the next frame's scene pass.
      for (const skeleton of held) delete (skeleton as { update?: unknown }).update
      held.length = 0
      // GTAOPass's own Points/Lines cache, in case its render threw halfway.
      const cache = (this as unknown as { _visibilityCache?: THREE.Object3D[] })._visibilityCache
      if (cache?.length) {
        for (const object of cache) object.visible = true
        cache.length = 0
      }
    }
  }

  /** Frees the GPU buffers (they are reallocated on the next render). */
  releaseTargets() {
    this.gtaoRenderTarget.dispose()
    this.pdRenderTarget.dispose()
    const normalTarget = (this as unknown as { normalRenderTarget?: THREE.WebGLRenderTarget }).normalRenderTarget
    normalTarget?.dispose()
    this.depthTexture?.dispose()
  }

  override dispose() {
    super.dispose()
    // GTAOPass.dispose misses these.
    this.gtaoMaterial.dispose()
    this.blendMaterial.dispose()
    this.depthTexture?.dispose()
    for (const material of this.normalMaterials.values()) material.dispose()
    this.normalMaterials.clear()
    this.hiddenMaterial?.dispose()
    this.hiddenMaterial = null
  }
}

/**
 * The scene render. With multisampling on it draws into its own multisampled
 * target and copies the resolved picture into the composer's buffer, so only
 * the scene itself is multisampled. (Multisampling the composer's two buffers
 * instead made every later full-screen pass fill a multisampled buffer and
 * resolve it again, and kept a second multisampled colour and depth buffer
 * alive for nothing.) Without multisampling it is a plain RenderPass.
 */
class ScenePass extends RenderPass {
  private target: THREE.WebGLRenderTarget | null = null
  private samples = 0
  private width = 1
  private height = 1
  private resolveDepth = false
  readonly copyMaterial: THREE.ShaderMaterial
  private readonly copyQuad: FullScreenQuad

  constructor(scene: THREE.Scene, camera: THREE.Camera) {
    super(scene, camera)
    this.copyMaterial = new THREE.ShaderMaterial({
      name: 'PokerSceneCopyShader',
      uniforms: { tDiffuse: { value: null as THREE.Texture | null } },
      vertexShader: 'varying vec2 vUv;\nvoid main() {\n\tvUv = uv;\n\tgl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );\n}',
      fragmentShader: 'uniform sampler2D tDiffuse;\nvarying vec2 vUv;\nvoid main() {\n\tgl_FragColor = texture2D( tDiffuse, vUv );\n}',
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    })
    this.copyQuad = new FullScreenQuad(this.copyMaterial)
  }

  /** The multisample count in use (0 = the scene draws straight into the composer's buffer). */
  get multisamples() {
    return this.samples
  }

  /** The depth of the scene just drawn, whichever target it went to. */
  depthTextureFor(readBuffer: THREE.WebGLRenderTarget): THREE.DepthTexture | null {
    return this.target ? this.target.depthTexture : readBuffer.depthTexture
  }

  setSamples(samples: number) {
    if (samples === this.samples) return
    this.samples = samples
    this.releaseTarget()
  }

  /** Whether the multisampled depth is resolved for a reader (the focus pull); a full-frame blit, so only while needed. */
  setDepthResolve(wanted: boolean) {
    this.resolveDepth = wanted
    if (this.target && this.target.resolveDepthBuffer !== wanted) this.target.resolveDepthBuffer = wanted
  }

  override setSize(width: number, height: number) {
    this.width = Math.max(1, Math.round(width))
    this.height = Math.max(1, Math.round(height))
    this.target?.setSize(this.width, this.height)
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number, maskActive: boolean) {
    if (this.samples <= 0) {
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive)
      return
    }
    if (!this.target) {
      this.target = new THREE.WebGLRenderTarget(this.width, this.height, {
        type: THREE.HalfFloatType,
        samples: this.samples,
        depthTexture: new THREE.DepthTexture(this.width, this.height),
      })
      this.target.texture.name = 'PokerScenePass.msaa'
      this.target.resolveDepthBuffer = this.resolveDepth
    }
    super.render(renderer, writeBuffer, this.target, deltaTime, maskActive)
    this.copyMaterial.uniforms.tDiffuse!.value = this.target.texture
    const autoClear = renderer.autoClear
    renderer.autoClear = false
    renderer.setRenderTarget(readBuffer)
    this.copyQuad.render(renderer)
    renderer.autoClear = autoClear
  }

  private releaseTarget() {
    if (!this.target) return
    this.target.depthTexture?.dispose()
    this.target.dispose()
    this.target = null
  }

  override dispose() {
    this.releaseTarget()
    this.copyMaterial.dispose()
    this.copyQuad.dispose()
  }
}

// ---------------------------------------------------------------------------
// Lens: focus pull (far-field depth of field) and an anamorphic streak

/**
 * View-space depth (from the camera) where the background starts to soften.
 * The seated camera sits at z = 6.05: the far seat's cards and face are at
 * ~10.5, the outer seats ~9, the basement back wall ~15. Everything nearer than
 * this (the table, every shown card, the hero's hands) is never touched.
 */
export const DOF_FOCUS_FAR = 12
/**
 * The live focus distance is the view depth of the farthest of these points
 * (each seat's head and cards, a little behind the seat) plus the margin, so
 * the table stays sharp from any camera (seated, spectator, debug).
 */
export const FOCUS_SEAT_POINTS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1.6, -4.7],
  [-2.3, 1.6, -4.3],
  [2.3, 1.6, -4.3],
  [-4.2, 1.6, -3.3],
  [4.2, 1.6, -3.3],
  [-5.4, 1.6, -1.7],
  [5.4, 1.6, -1.7],
]
export const FOCUS_FAR_MARGIN = 1.6
/** Depth over which the background ramps to full blur. */
export const DOF_BLUR_RANGE = 4.5
/** Full blur radius as a fraction of the frame height (~5px at 1080p): gentle. */
export const DOF_MAX_RADIUS = 0.0048
/** How fast the focus pull eases in and out (per second). */
export const DOF_EASE_IN = 1.6
export const DOF_EASE_OUT = 1.1

const FocusPullShader = {
  name: 'PokerFocusPullShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    cameraNear: { value: 0.1 },
    cameraFar: { value: 60 },
    focusFar: { value: DOF_FOCUS_FAR },
    blurRange: { value: DOF_BLUR_RANGE },
    amount: { value: 0 },
    radius: { value: new THREE.Vector2(DOF_MAX_RADIUS, DOF_MAX_RADIUS) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    #include <packing>
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform float cameraNear;
    uniform float cameraFar;
    uniform float focusFar;
    uniform float blurRange;
    uniform float amount;
    uniform vec2 radius;
    varying vec2 vUv;
    float blurOf(vec2 uv) {
      float viewZ = -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, cameraNear, cameraFar);
      return clamp((viewZ - focusFar) / blurRange, 0.0, 1.0) * amount;
    }
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      float blur = blurOf(vUv);
      // In focus: the exact texel, untouched.
      if (blur < 0.02) { gl_FragColor = base; return; }
      vec3 sum = base.rgb;
      float weight = 1.0;
      for (int i = 0; i < 16; i++) {
        float fi = float(i);
        float ring = sqrt((fi + 0.5) / 16.0);
        float angle = fi * 2.39996;
        vec2 uv = vUv + vec2(cos(angle), sin(angle)) * ring * radius * blur;
        // A sample only spreads here if its own blur reaches this far: sharp
        // cards and faces never bleed into the soft background behind them.
        float w = clamp((blurOf(uv) - ring * blur) * 10.0 + 1.0, 0.0, 1.0);
        sum += texture2D(tDiffuse, uv).rgb * w;
        weight += w;
      }
      gl_FragColor = vec4(sum / weight, base.a);
    }
  `,
}

/**
 * Far-field depth of field, drawn right after the scene render: it reads the
 * scene's own depth (a DepthTexture on the composer targets, so alpha-cut
 * cards are in it, unlike the AO depth). Disabled (zero cost) whenever the
 * focus pull is at rest.
 */
class FocusPullPass extends Pass {
  readonly material: THREE.ShaderMaterial
  private readonly quad: FullScreenQuad

  constructor(
    private readonly camera: THREE.Camera,
    /** Where the scene's depth is (the scene pass may have drawn into its own multisampled target). */
    private readonly sceneDepth: (readBuffer: THREE.WebGLRenderTarget) => THREE.DepthTexture | null
  ) {
    super()
    this.material = new THREE.ShaderMaterial({
      name: FocusPullShader.name,
      uniforms: THREE.UniformsUtils.clone(FocusPullShader.uniforms),
      vertexShader: FocusPullShader.vertexShader,
      fragmentShader: FocusPullShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    })
    this.quad = new FullScreenQuad(this.material)
    this.enabled = false
  }

  override setSize(width: number, height: number) {
    const aspect = height > 0 ? width / height : 1
    ;(this.material.uniforms.radius!.value as THREE.Vector2).set(DOF_MAX_RADIUS / Math.max(aspect, 1e-3), DOF_MAX_RADIUS)
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const uniforms = this.material.uniforms
    uniforms.tDiffuse!.value = readBuffer.texture
    uniforms.tDepth!.value = this.sceneDepth(readBuffer)
    const camera = this.camera as THREE.PerspectiveCamera
    if (camera.isPerspectiveCamera) {
      uniforms.cameraNear!.value = camera.near
      uniforms.cameraFar!.value = camera.far
    }
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer)
    this.quad.render(renderer)
  }

  override dispose() {
    this.material.dispose()
    this.quad.dispose()
  }
}

/**
 * The streak smears the bloom's second blurred mip (already ~20px soft, so
 * the taps below never show as dots). Only its brighter blobs streak (the
 * bulb, neon cores), not faint chip and brass glints.
 */
export const STREAK_LUMA_START = 0.08
export const STREAK_LUMA_FULL = 0.6
/** Bloom mip the streak reads (UnrealBloomPass.renderTargetsVertical index). */
export const STREAK_BLOOM_MIP = 1
/** Half-width of the streak as a fraction of the frame width. */
export const STREAK_SPREAD = 0.2

const StreakShader = {
  name: 'PokerStreakShader',
  uniforms: {
    tBright: { value: null as THREE.Texture | null },
    spread: { value: STREAK_SPREAD },
    lumaStart: { value: STREAK_LUMA_START },
    lumaFull: { value: STREAK_LUMA_FULL },
  },
  vertexShader: FocusPullShader.vertexShader,
  fragmentShader: /* glsl */ `
    uniform sampler2D tBright;
    uniform float spread;
    uniform float lumaStart;
    uniform float lumaFull;
    varying vec2 vUv;
    void main() {
      vec3 sum = vec3(0.0);
      for (int i = -24; i <= 24; i++) {
        float t = float(i) / 24.0;
        vec3 c = texture2D(tBright, vec2(vUv.x + t * spread, vUv.y)).rgb;
        float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
        sum += c * smoothstep(lumaStart, lumaFull, luma) * exp(-abs(t) * 3.2);
      }
      gl_FragColor = vec4(sum / 12.0, 1.0);
    }
  `,
}

/**
 * A wide, thin horizontal smear of the bloom's bright pass, drawn into a tiny
 * buffer (1/4 width, 1/16 height) and added in the vignette pass. Costs one
 * small draw; disabled when the theme has no streak or below the top tier.
 */
class StreakPass extends Pass {
  readonly target: THREE.WebGLRenderTarget
  readonly material: THREE.ShaderMaterial
  private readonly quad: FullScreenQuad

  constructor(private readonly bloom: UnrealBloomPass) {
    super()
    this.needsSwap = false
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false })
    this.target.texture.name = 'PokerStreak'
    this.material = new THREE.ShaderMaterial({
      name: StreakShader.name,
      uniforms: THREE.UniformsUtils.clone(StreakShader.uniforms),
      vertexShader: StreakShader.vertexShader,
      fragmentShader: StreakShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    })
    this.quad = new FullScreenQuad(this.material)
    this.enabled = false
  }

  override setSize(width: number, height: number) {
    this.target.setSize(Math.max(1, Math.round(width / 4)), Math.max(1, Math.round(height / 16)))
  }

  override render(renderer: THREE.WebGLRenderer) {
    const mip = this.bloom.renderTargetsVertical[STREAK_BLOOM_MIP] ?? this.bloom.renderTargetBright
    this.material.uniforms.tBright!.value = mip.texture
    renderer.setRenderTarget(this.target)
    this.quad.render(renderer)
  }

  override dispose() {
    this.target.dispose()
    this.material.dispose()
    this.quad.dispose()
  }
}

/** OutputPass's define per tone-mapping mode (mirrors three's OutputPass.render). */
const OUTPUT_TONE_MAPPING_DEFINES: Partial<Record<THREE.ToneMapping, string>> = {
  [THREE.LinearToneMapping]: 'LINEAR_TONE_MAPPING',
  [THREE.ReinhardToneMapping]: 'REINHARD_TONE_MAPPING',
  [THREE.CineonToneMapping]: 'CINEON_TONE_MAPPING',
  [THREE.ACESFilmicToneMapping]: 'ACES_FILMIC_TONE_MAPPING',
  [THREE.AgXToneMapping]: 'AGX_TONE_MAPPING',
  [THREE.NeutralToneMapping]: 'NEUTRAL_TONE_MAPPING',
  [THREE.CustomToneMapping]: 'CUSTOM_TONE_MAPPING',
}

export interface LensSettings {
  /** Edge chromatic aberration + distortion, 0..1 (0 = off). */
  edges: number
  /** Anamorphic streak strength (0 = off). */
  streak: number
}

export interface PostFx {
  /** Top quality tier only: focus pull, edge aberration/distortion and the streak may run. */
  setLensEnabled: (enabled: boolean) => void
  /** Per-theme lens look; omitted fields keep their value. */
  setLens: (lens: Partial<LensSettings>) => void
  /**
   * Focus pull target, 0..1 (0 = everything sharp). Call every frame with the
   * frame delta; it eases, and the pass switches itself off at rest.
   */
  setFocusPull: (target: number, delta: number, focusFar?: number) => void
  /** Current eased focus pull (0 at rest), for tests and debugging. */
  readonly focusPull: number
  composer: EffectComposer
  bloom: UnrealBloomPass
  fxaa: ShaderPass
  /** The vignette's strength uniform (roomLife.ts darkens the edges a hair on an all-in). */
  vignetteStrength: { value: number }
  /** Contact-shadow AO pass (null when it could not be created). */
  ambientOcclusion: GTAOPass | null
  /** Top quality tier only: AO on. Off frees its buffers. */
  setAmbientOcclusion: (enabled: boolean) => void
  /** Scale on the AO buffer (a fine quality step); takes effect at the next setSize. */
  setAmbientOcclusionDetail: (detail: number) => void
  /**
   * Load-time warm-up: draws the idle lens passes once, and (unless
   * `drawAmbientOcclusion` is false) the AO pass, so its override-normal
   * programs (one per mesh kind: plain, skinned, instanced) link now, not
   * mid-hand. Call that form while the hidden objects are temporarily visible.
   * After startCompile the AO programs are already linking in the background
   * and the (blocking, whole-scene) AO draw is not needed: pass false.
   */
  precompile: (drawAmbientOcclusion?: boolean) => void
  /**
   * Starts (and never waits for) the shader links `root` needs through this
   * chain: its materials' composer-target variants and the AO pass's normal
   * programs. Pair with ProgramGate (shaderWarmup.ts) to know when they are done.
   */
  startCompile: (root: THREE.Object3D, queue?: CompileQueue) => void
  /** Retunes the display grade (see GradeSettings); omitted fields keep their value. */
  setGrade: (grade: Partial<GradeSettings>) => void
  /** Live grade uniforms, for tests and debugging. */
  grade: Readonly<{ lift: { value: number }; contrast: { value: number }; warmth: { value: number }; shadowTint: { value: THREE.Vector3 } }>
  setSize: (width: number, height: number, pixelRatio: number) => void
  /** Full-resolution bloom (false) or a half-resolution bloom chain (true). */
  setReducedBloom: (reduced: boolean) => void
  /**
   * Top quality tier only: multisample the composer's targets (true geometric
   * antialiasing on card, chip and rail edges) and drop the FXAA blur. Lower
   * tiers keep single-sample targets + FXAA.
   */
  setMultisample: (samples: number) => void
  /**
   * Lowest quality tier: false leaves only the scene render and the output
   * pass (tone mapping, sRGB, grade). The scene still draws into the
   * composer's target, so every tier uses the same shader programs and a tier
   * change never compiles one.
   */
  setEffectsEnabled: (enabled: boolean) => void
  /** Whether bloom, vignette and the lens may run (see setEffectsEnabled). */
  readonly effectsEnabled: boolean
  dispose: () => void
}

/**
 * Bloom only catches genuinely bright pixels (brass glints, winner glow,
 * all-in ember) because the threshold sits above the lit felt and faces.
 */
export function createPostFx(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera
): PostFx {
  const composer = new EffectComposer(renderer)
  const scenePass = new ScenePass(scene, camera)
  composer.addPass(scenePass)
  // The scene render keeps its depth (MSAA depth is resolved into it) for the
  // focus pull, which reads it right after the scene pass and before anything
  // else draws into that target.
  for (const target of [composer.renderTarget1, composer.renderTarget2]) {
    target.depthTexture = new THREE.DepthTexture(1, 1)
  }
  const focusPull = new FocusPullPass(camera, readBuffer => scenePass.depthTextureFor(readBuffer))
  composer.addPass(focusPull)
  // Contact shadows on the HDR scene colour, before bloom and tone mapping.
  let ambientOcclusion: ContactShadowPass | null = null
  try {
    ambientOcclusion = new ContactShadowPass(scene, camera, 1, 1)
    ambientOcclusion.output = GTAOPass.OUTPUT.Default
    ambientOcclusion.blendIntensity = AO_BLEND
    ambientOcclusion.updateGtaoMaterial({
      radius: AO_RADIUS,
      distanceExponent: AO_DISTANCE_EXPONENT,
      thickness: AO_THICKNESS,
      distanceFallOff: AO_DISTANCE_FALLOFF,
      scale: AO_SCALE,
      samples: AO_SAMPLES,
      screenSpaceRadius: false,
    })
    ambientOcclusion.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 })
    composer.addPass(ambientOcclusion)
  } catch (error) {
    console.warn('Contact shadows (GTAO) unavailable.', error)
    ambientOcclusion?.dispose()
    ambientOcclusion = null
  }
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.24, 0.32, 0.97)
  // One NaN/Inf pixel from any shader would otherwise be blurred by the bloom
  // mips across the whole frame and composited back: the table goes black until
  // a reload. Scrub bad texels where the bloom reads the scene.
  const highPass = bloom.materialHighPassFilter
  highPass.fragmentShader = highPass.fragmentShader.replace(
    'vec4 texel = texture2D( tDiffuse, vUv );',
    'vec4 texel = texture2D( tDiffuse, vUv );\n\t\t\tif ( any( isnan( texel ) ) || any( isinf( texel ) ) ) texel = vec4( 0.0 );'
  )
  highPass.needsUpdate = true
  composer.addPass(bloom)
  const streak = new StreakPass(bloom)
  composer.addPass(streak)
  const vignettePass = new ShaderPass(VignetteShader)
  vignettePass.uniforms.tStreak!.value = streak.target.texture
  // Drives the grain: the pass owns its uniforms, so stamp the clock as it renders.
  const renderVignette = vignettePass.render.bind(vignettePass)
  vignettePass.render = (...args: Parameters<ShaderPass['render']>) => {
    vignettePass.uniforms.time!.value = (performance.now() / 1000) % 1000
    renderVignette(...args)
  }
  composer.addPass(vignettePass)
  const outputPass = new OutputPass()
  // The colour grade rides inside the output pass (no extra full-screen pass).
  const gradeUniforms = {
    gradeLift: { value: DEFAULT_GRADE.lift },
    gradeContrast: { value: DEFAULT_GRADE.contrast },
    gradeWarmth: { value: DEFAULT_GRADE.warmth },
    gradeShadowTint: { value: new THREE.Vector3() },
  }
  const writeShadowTint = (tint: THREE.ColorRepresentation) => {
    // The tint is a display (sRGB) value: read it back un-linearised.
    const rgb = new THREE.Color(tint).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace)
    gradeUniforms.gradeShadowTint.value.set(rgb.r, rgb.g, rgb.b)
  }
  writeShadowTint(DEFAULT_GRADE.shadowTint)
  // Off until setSize has given it a real texel size (a 1x1 texel would tap a whole screen away).
  let sharpenSized = false
  const sharpenUniforms = {
    sharpenAmount: { value: 0 },
    sharpenTexel: { value: new THREE.Vector2(1, 1) },
  }
  Object.assign(outputPass.uniforms, gradeUniforms, sharpenUniforms)
  outputPass.material.fragmentShader = injectSharpen(injectGrade(outputPass.material.fragmentShader))
  outputPass.material.needsUpdate = true
  composer.addPass(outputPass)
  const fxaa = new ShaderPass(FXAAShader)
  composer.addPass(fxaa)
  const maxSamples = renderer.capabilities.maxSamples ?? 0

  let reducedBloom = false
  let aoDetail = 1
  const size = { width: 1, height: 1, pixelRatio: 1 }
  const applyBloomSize = () => {
    const scale = reducedBloom ? 0.5 : 1
    bloom.setSize(
      Math.max(1, Math.round(size.width * size.pixelRatio * scale)),
      Math.max(1, Math.round(size.height * size.pixelRatio * scale))
    )
  }

  const lens: LensSettings = { edges: 0, streak: 0 }
  let lensEnabled = false
  let effectsEnabled = true
  let multisampled = false
  let focusAmount = 0
  /**
   * The focus pull is the only reader of the scene depth. With multisampled
   * targets that depth has to be resolved (a full-frame blit) after every scene
   * render: skip it whenever the pull is at rest.
   */
  const setDepthResolve = (wanted: boolean) => {
    scenePass.setDepthResolve(wanted)
  }
  const applyLens = () => {
    const lensOn = lensEnabled && effectsEnabled
    vignettePass.uniforms.lensAmount!.value = lensOn ? lens.edges : 0
    const streakOn = lensOn && lens.streak > 0
    vignettePass.uniforms.streakStrength!.value = streakOn ? lens.streak : 0
    streak.enabled = streakOn
    if (!lensOn) {
      focusAmount = 0
      focusPull.enabled = false
      setDepthResolve(false)
    }
  }
  // Same program on every tier: only the uniform moves (0 = the bottom tier skips the taps).
  const applySharpen = () => {
    sharpenUniforms.sharpenAmount.value = !sharpenSized || !effectsEnabled ? 0 : multisampled ? SHARPEN_TOP : SHARPEN_REDUCED
  }
  const applyPasses = () => {
    bloom.enabled = effectsEnabled
    vignettePass.enabled = effectsEnabled
    fxaa.enabled = effectsEnabled && !multisampled
    applySharpen()
    applyLens()
  }
  setDepthResolve(false)

  return {
    composer,
    bloom,
    fxaa,
    vignetteStrength: vignettePass.uniforms.strength!,
    ambientOcclusion,
    setLensEnabled(enabled) {
      if (enabled === lensEnabled) return
      lensEnabled = enabled
      applyLens()
    },
    setLens(next) {
      if (next.edges !== undefined && Number.isFinite(next.edges)) lens.edges = THREE.MathUtils.clamp(next.edges, 0, 1)
      if (next.streak !== undefined && Number.isFinite(next.streak)) lens.streak = THREE.MathUtils.clamp(next.streak, 0, 1)
      applyLens()
    },
    setFocusPull(target, delta, focusFar) {
      if (focusFar !== undefined && Number.isFinite(focusFar)) {
        focusPull.material.uniforms.focusFar!.value = THREE.MathUtils.clamp(focusFar, 2, 50)
      }
      const goal = lensEnabled && effectsEnabled && Number.isFinite(target) ? THREE.MathUtils.clamp(target, 0, 1) : 0
      const step = Number.isFinite(delta) ? Math.max(0, delta) : 0
      focusAmount = goal > focusAmount
        ? Math.min(goal, focusAmount + step * DOF_EASE_IN)
        : Math.max(goal, focusAmount - step * DOF_EASE_OUT)
      // Smoothstep the linear ramp: the pull starts and settles softly.
      focusPull.material.uniforms.amount!.value = focusAmount * focusAmount * (3 - 2 * focusAmount)
      focusPull.enabled = focusAmount > 0.001
      setDepthResolve(focusPull.enabled)
    },
    get focusPull() {
      return focusAmount
    },
    setAmbientOcclusionDetail(detail) {
      aoDetail = detail
    },
    setAmbientOcclusion(enabled) {
      if (!ambientOcclusion || ambientOcclusion.enabled === enabled) return
      ambientOcclusion.enabled = enabled
      if (!enabled) ambientOcclusion.releaseTargets()
    },
    startCompile(root, queue) {
      startCompile(renderer, root, camera, scene, composer.readBuffer, queue)
      if (ambientOcclusion) {
        startOverrideCompile(renderer, root, camera, scene, composer.readBuffer, ambientOcclusion.normalMaterial, skipsAmbientOcclusion, queue)
      }
      if (root !== scene) return
      // The passes' own full-screen programs, in every form a quality tier
      // draws them (into a buffer, or onto the canvas when last in the chain).
      // A pass draws its quad as its own lightless scene: compile it the same way.
      const quadOf = (material: THREE.Material) => (new FullScreenQuad(material) as unknown as { _mesh: THREE.Mesh })._mesh
      const link = (material: THREE.Material | undefined, target: THREE.WebGLRenderTarget | null) => {
        if (!material) return
        const quad = quadOf(material)
        try {
          startCompile(renderer, quad, camera, quad as unknown as THREE.Scene, target)
        } catch {
          // Links on first draw instead.
        }
      }
      // The output pass picks its tone-mapping defines on first render: set
      // them now (exactly as it would), or the program linked here is not the
      // one it draws with.
      const output = outputPass as unknown as { _outputColorSpace: string | null; _toneMapping: number | null }
      if (output._outputColorSpace !== renderer.outputColorSpace || output._toneMapping !== renderer.toneMapping) {
        const defines: Record<string, string> = {}
        if (THREE.ColorManagement.getTransfer(renderer.outputColorSpace) === THREE.SRGBTransfer) defines.SRGB_TRANSFER = ''
        const toneDefine = OUTPUT_TONE_MAPPING_DEFINES[renderer.toneMapping]
        if (toneDefine) defines[toneDefine] = ''
        outputPass.material.defines = defines
        outputPass.material.needsUpdate = true
        output._outputColorSpace = renderer.outputColorSpace
        output._toneMapping = renderer.toneMapping
      }
      const toBuffer: Array<THREE.Material | undefined> = [
        scenePass.copyMaterial,
        focusPull.material,
        streak.material,
        vignettePass.material,
        outputPass.material,
        bloom.materialHighPassFilter,
        ...bloom.separableBlurMaterials,
        bloom.compositeMaterial,
        bloom.blendMaterial,
      ]
      if (ambientOcclusion) {
        toBuffer.push(
          ambientOcclusion.gtaoMaterial,
          ambientOcclusion.pdMaterial,
          ambientOcclusion.depthRenderMaterial,
          ambientOcclusion.copyMaterial,
          ambientOcclusion.blendMaterial
        )
      }
      const links: Array<() => void> = toBuffer.map(material => () => link(material, composer.readBuffer))
      links.push(() => link(outputPass.material, null), () => link(fxaa.material, null))
      for (const start of links) {
        if (queue) queue.add(start)
        else start()
      }
    },
    precompile(drawAmbientOcclusion = true) {
      const previous = renderer.getRenderTarget()
      // The lens passes are idle at load: draw each once so their programs
      // link now, not on the first all-in.
      try {
        focusPull.render(renderer, composer.writeBuffer, composer.readBuffer)
        streak.render(renderer)
        // Below the top tier FXAA is the last pass (drawn to the canvas) and the
        // output pass draws into a buffer instead: two programs the top tier
        // never uses. Link them now, not on the first step down. (The canvas is
        // not on screen yet at load, so the stray FXAA draw is never seen.)
        const fxaaToScreen = fxaa.renderToScreen
        const outputToScreen = outputPass.renderToScreen
        try {
          fxaa.renderToScreen = true
          fxaa.render(renderer, composer.writeBuffer, composer.readBuffer, 0, false)
          outputPass.renderToScreen = false
          outputPass.render(renderer, composer.writeBuffer, composer.readBuffer, 0, false)
        } finally {
          fxaa.renderToScreen = fxaaToScreen
          outputPass.renderToScreen = outputToScreen
        }
      } catch (error) {
        console.warn('Lens pass warm-up failed; it compiles on first draw.', error)
      } finally {
        renderer.setRenderTarget(previous)
      }
      if (!drawAmbientOcclusion || !ambientOcclusion?.enabled) return
      try {
        ambientOcclusion.render(renderer, composer.writeBuffer, composer.readBuffer, 0, false)
        for (const program of renderer.info.programs ?? []) program.getUniforms()
      } catch (error) {
        console.warn('Contact shadow warm-up failed; it compiles on first draw.', error)
      } finally {
        renderer.setRenderTarget(previous)
      }
    },
    grade: {
      lift: gradeUniforms.gradeLift,
      contrast: gradeUniforms.gradeContrast,
      warmth: gradeUniforms.gradeWarmth,
      shadowTint: gradeUniforms.gradeShadowTint,
    },
    setGrade(grade) {
      if (grade.lift !== undefined) gradeUniforms.gradeLift.value = THREE.MathUtils.clamp(grade.lift, 0, 0.2)
      if (grade.contrast !== undefined) gradeUniforms.gradeContrast.value = THREE.MathUtils.clamp(grade.contrast, 0, 1)
      if (grade.warmth !== undefined) gradeUniforms.gradeWarmth.value = THREE.MathUtils.clamp(grade.warmth, -0.2, 0.2)
      if (grade.shadowTint !== undefined) writeShadowTint(grade.shadowTint)
    },
    setSize(width, height, pixelRatio) {
      size.width = width
      size.height = height
      size.pixelRatio = pixelRatio
      // composer.setSize resizes every pass (the AO pass applies this scale).
      if (ambientOcclusion) ambientOcclusion.resolutionScale = getAmbientOcclusionScale(width, height, pixelRatio, aoDetail)
      composer.setPixelRatio(pixelRatio)
      composer.setSize(width, height)
      applyBloomSize()
      const resolution = fxaa.material.uniforms.resolution?.value as THREE.Vector2 | undefined
      resolution?.set(1 / (width * pixelRatio), 1 / (height * pixelRatio))
      // The output pass reads the composer buffer, which is the canvas size (rounded like the composer).
      sharpenUniforms.sharpenTexel.value.set(
        1 / Math.max(1, Math.floor(width * pixelRatio)),
        1 / Math.max(1, Math.floor(height * pixelRatio))
      )
      sharpenSized = true
      applySharpen()
    },
    setReducedBloom(reduced) {
      if (reduced === reducedBloom) return
      reducedBloom = reduced
      applyBloomSize()
    },
    setMultisample(samples) {
      const wanted = Math.max(0, Math.min(samples, maxSamples))
      if (scenePass.multisamples === wanted) return
      // Only the scene pass's own target is multisampled (reallocated on next use).
      scenePass.setSamples(wanted)
      multisampled = wanted > 0
      applyPasses()
    },
    setEffectsEnabled(enabled) {
      if (enabled === effectsEnabled) return
      effectsEnabled = enabled
      applyPasses()
    },
    get effectsEnabled() {
      return effectsEnabled
    },
    dispose() {
      composer.dispose()
      scenePass.dispose()
      bloom.dispose()
      // EffectComposer.dispose does not dispose its passes.
      ambientOcclusion?.dispose()
      focusPull.dispose()
      streak.dispose()
      composer.renderTarget1.depthTexture?.dispose()
      composer.renderTarget2.depthTexture?.dispose()
    },
  }
}

/**
 * 0 = everything (contact-shadow AO, bloom, vignette, lens and focus pull,
 * MSAA, smoke) and a 2048 key shadow;
 * 1 = no AO, no lens or focus pull, no smoke, half-res bloom, FXAA, lower pixel
 * ratio, 1024 shadow;
 * 2 = no post effects: the scene still goes through the composer (scene pass +
 * output pass only), so no tier needs its own shader variants;
 * 3 = potato (weak laptops, Chromebooks): tier 2 plus a much lower render
 * scale, a 512 key shadow refreshed a few times a second, a 30 fps cap and
 * half-rate idle avatars (see DesktopPokerRoom3D). Still the same programs:
 * changing tier never links a shader.
 */
export type RenderQuality = 0 | 1 | 2 | 3
/** The bottom of the ladder. */
export const LOWEST_RENDER_QUALITY: RenderQuality = 3

/**
 * Small steps inside the top tier (RenderQuality 0), taken one at a time before the room gives up a
 * whole tier: fewer MSAA samples first (least visible), then a slightly coarser contact-shadow buffer
 * and pixel ratio. None of them changes a shader program, only render target sizes.
 */
export interface FineQualityStep {
  /** MSAA samples on the composer targets. */
  msaa: number
  /** Scale on the contact-shadow (AO) buffer, on top of getAmbientOcclusionScale. */
  ao: number
  /** Scale on the canvas pixel ratio. */
  pixelRatio: number
}
export const FINE_QUALITY_STEPS: readonly FineQualityStep[] = [
  { msaa: 4, ao: 1, pixelRatio: 1 },
  { msaa: 2, ao: 1, pixelRatio: 1 },
  { msaa: 2, ao: 0.8, pixelRatio: 0.94 },
  { msaa: 2, ao: 0.65, pixelRatio: 0.88 },
]
export const FINE_QUALITY_MAX = FINE_QUALITY_STEPS.length - 1

/** Median frame time (ms) above which a window counts as slow: about 45 fps. */
export const FRAME_BUDGET_SLOW_MS = 22
/** Median frame time (ms) below which a window counts as having headroom (with p80 under 18.5). */
export const FRAME_BUDGET_FAST_MS = 17.5
/** Seconds no step down is tried again after the whole ladder bought nothing (see FrameBudget). */
export const FRAME_BUDGET_FUTILE_SECONDS = 1800

/**
 * Adaptive quality: watches steady-state frame times and steps render quality
 * down when the device can't hold about 45fps, and back up when it has headroom.
 *
 * - It walks a ladder: the fine steps of the top tier (`fine`, see FINE_QUALITY_STEPS),
 *   then tier 1, then tier 2. One rung at a time, never two.
 * - The first seconds after start (and after any avatar load, resume or
 *   resize, see `settle`) are ignored: shader compiles and model uploads are
 *   one-off stalls, not the device's steady cost.
 * - Single hitches (>250ms: GC, tab switch, a React commit) never count.
 * - It uses the window median, and needs two slow windows in a row to step down
 *   and five fast ones to step up: a few slow frames can't trigger a change.
 * - Hysteresis: between the slow and the fast mark nothing moves; after any step
 *   down no step up is tried for 45s, and for 3 minutes when an upgrade had to be undone
 *   (doubling each time it happens again).
 * - If the bottom of the ladder is no faster than the top was (the frame time is the
 *   CPU's or the display's, not the pixels'), it goes back to full quality and stays.
 */
export class FrameBudget {
  level: RenderQuality = 0
  /**
   * Where the picture goes back to when the whole ladder bought nothing (the
   * frame time is the CPU's or the display's): tier 0, or the tier a device
   * detected as weak started on (see deviceTier.ts), so a slow CPU never
   * lands on the most expensive picture.
   */
  restLevel: RenderQuality = 0
  /** Rung inside the top tier (index into FINE_QUALITY_STEPS); stays at the last rung in tiers 1 and 2. */
  fine = 0
  /** Median of the last full window (ms), for the debug readout; 0 before the first. */
  lastMedian = 0
  private samples: number[] = []
  private settleUntil: number
  private cooldownUntil = 0
  private upgradeBlockedUntil = 0
  private downBlockedUntil = 0
  private lastUpgradeAt = Number.NEGATIVE_INFINITY
  private fastWindows = 0
  private failedUpgrades = 0
  private slowWindows = 0
  /** Median frame time at full quality when the current descent began (0 when not descending). */
  private descentFrom = 0
  private readonly window: number

  constructor(startTime = 0, private readonly warmupSeconds = 5, window = 120) {
    this.window = window
    this.settleUntil = startTime + warmupSeconds
  }

  /** Ignore frame times until `time + seconds` (loads, resumes, resizes). */
  settle(time: number, seconds = 2.5) {
    this.settleUntil = Math.max(this.settleUntil, time + seconds)
    this.samples.length = 0
  }

  /**
   * Feed one real (unclamped) frame time.
   * @returns the new quality tier when the tier changes, otherwise null. A fine step changes `fine` only.
   */
  push(deltaSeconds: number, time: number): RenderQuality | null {
    if (time < this.settleUntil || time < this.cooldownUntil) return null
    const ms = deltaSeconds * 1000
    if (ms > 250) return null
    this.samples.push(ms)
    if (this.samples.length < this.window) return null
    const sorted = this.samples.slice().sort((a, b) => a - b)
    this.samples.length = 0
    const median = sorted[sorted.length >> 1]!
    const p80 = sorted[Math.floor(sorted.length * 0.8)]!
    this.lastMedian = median
    // One slow window (a GC, a model load, a busy tab) is not a slow machine.
    this.slowWindows = median > FRAME_BUDGET_SLOW_MS ? this.slowWindows + 1 : 0
    if (this.slowWindows >= 2 && time >= this.downBlockedUntil) {
      this.slowWindows = 0
      this.fastWindows = 0
      if (this.level >= LOWEST_RENDER_QUALITY) {
        // The whole ladder is spent. If it bought nothing, the pixels were never the cost:
        // give the picture back and leave it alone.
        if (this.descentFrom > 0 && median > this.descentFrom * 0.9) {
          this.descentFrom = 0
          this.downBlockedUntil = time + FRAME_BUDGET_FUTILE_SECONDS
          this.cooldownUntil = time + 1.5
          this.level = this.restLevel
          this.fine = this.restLevel === 0 ? 0 : FINE_QUALITY_MAX
          return this.level
        }
        this.descentFrom = 0
        return null
      }
      if (this.descentFrom === 0 && this.level === this.restLevel && (this.level > 0 || this.fine === 0)) this.descentFrom = median
      // Every quality change reallocates the render targets (a hitch of its own),
      // so settle on a rung: after any step down, stay there for a while, and
      // much longer if the last step up did not hold.
      // An upgrade that is undone again and again backs off further each time (3, 6, 12... minutes).
      const undone = time - this.lastUpgradeAt < 20
      this.failedUpgrades = undone ? this.failedUpgrades + 1 : time - this.lastUpgradeAt > 120 ? 0 : this.failedUpgrades
      this.upgradeBlockedUntil = Math.max(
        this.upgradeBlockedUntil,
        time + (undone ? Math.min(FRAME_BUDGET_FUTILE_SECONDS, 180 * 2 ** (this.failedUpgrades - 1)) : 45)
      )
      this.cooldownUntil = time + 1.5
      if (this.level === 0 && this.fine < FINE_QUALITY_MAX) {
        this.fine += 1
        return null
      }
      this.fine = FINE_QUALITY_MAX
      this.level = (this.level + 1) as RenderQuality
      return this.level
    }
    const lowered = this.level > 0 || this.fine > 0
    if (lowered && median < FRAME_BUDGET_FAST_MS && p80 < 18.5 && time >= this.upgradeBlockedUntil) {
      this.fastWindows += 1
      if (this.fastWindows >= 5) {
        this.fastWindows = 0
        this.descentFrom = 0
        this.cooldownUntil = time + 1.5
        this.lastUpgradeAt = time
        if (this.level > 0) {
          this.level = (this.level - 1) as RenderQuality
          return this.level
        }
        this.fine -= 1
      }
    } else {
      this.fastWindows = 0
    }
    return null
  }
}

/**
 * Holds a decided quality change until the table is still, so the picture never changes under a
 * moving card, chip or hand. `busy` is asked each frame; after `maxHold` seconds it goes anyway.
 */
export class QualityChangeGate {
  private pendingSince = Number.NEGATIVE_INFINITY
  pending = false

  constructor(private readonly maxHold = 14) {}

  request(time: number) {
    if (this.pending) return
    this.pending = true
    this.pendingSince = time
  }

  /** True on the one frame the pending change should be applied. */
  release(time: number, busy: boolean, maxHold = this.maxHold): boolean {
    if (!this.pending) return false
    if (busy && time - this.pendingSince < maxHold) return false
    this.pending = false
    return true
  }
}
