import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { NeonSpec, ThemePropsId } from './tableThemes'
import {
  BASEMENT_ATLAS,
  BASEMENT_ATLAS_SIZE,
  basementPanelingBoardEdges,
  createBasementAtlasNormal,
  createBasementAtlasTexture,
  createBasementRugSet,
  createGlassSmudgeTexture,
  createRadialGlowTexture,
  createSparkleTexture,
  createSurfaceSet,
  createTrimWoodSet,
  type AtlasRect,
  type TextureSink,
} from './themeTextures'

/**
 * Theme-specific props, built into named THREE.Groups so a theme switch can
 * dispose the old set and build the new one without a reload.
 *
 *   theme-props          the root added to the scene
 *     theme-decor        set dressing; hidden by the chill room
 *     theme-fx           additive glows, cones and twinkles; hidden by chill
 *                        and by the lower render-quality tiers
 *
 * Everything is merged by material (vertex colours carry the per-object
 * colour), so each theme costs a handful of draw calls. Props never cast
 * shadows and never move: their matrices are baked by themeApply.ts, and any
 * animation (twinkle, flicker) lives in shaders driven by themeClock().
 */

export interface ThemeBuild {
  group: THREE.Group
  decor: THREE.Group
  fx: THREE.Group
  /** Neon sign materials the room's flicker loop drives (see runtime.neonMaterials). */
  neonMaterials: THREE.MeshStandardMaterial[]
  /** Textures this build owns (disposed with it). */
  textures: THREE.Texture[]
}

export const THEME_GROUP_NAMES = {
  root: 'theme-props',
  decor: 'theme-decor',
  fx: 'theme-fx',
} as const

// ---------------------------------------------------------------------------
// Clock (reduced motion aware)

let motionQuery: MediaQueryList | null | undefined

function reducedMotion() {
  if (motionQuery === undefined) {
    motionQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null
  }
  return motionQuery?.matches ?? false
}

/** Seconds for shader animation; frozen at 0 when the user prefers reduced motion. */
export function themeClock() {
  if (reducedMotion()) return 0
  return (performance.now() / 1000) % 1000
}

// ---------------------------------------------------------------------------
// Geometry helpers

/** A geometry and its colour; null keeps a per-vertex `color` attribute the geometry already carries. */
type ColoredPart = readonly [THREE.BufferGeometry, THREE.ColorRepresentation | null]

/** Merges parts into one geometry carrying a per-part vertex colour. */
export function mergeColored(parts: readonly ColoredPart[]): THREE.BufferGeometry | null {
  if (parts.length === 0) return null
  const color = new THREE.Color()
  const prepared = parts.map(([source, value]) => {
    const geometry = source.index ? source.toNonIndexed() : source
    if (geometry !== source) source.dispose()
    const keep = value === null && geometry.getAttribute('color')?.itemSize === 3
    for (const name of Object.keys(geometry.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv' && !(keep && name === 'color')) geometry.deleteAttribute(name)
    }
    if (!geometry.getAttribute('uv')) {
      geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 2), 2))
    }
    if (keep) return geometry
    color.set(value ?? '#ffffff')
    const count = geometry.getAttribute('position').count
    const colors = new Float32Array(count * 3)
    for (let index = 0; index < count; index += 1) {
      colors[index * 3] = color.r
      colors[index * 3 + 1] = color.g
      colors[index * 3 + 2] = color.b
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    return geometry
  })
  const merged = mergeGeometries(prepared, false)
  prepared.forEach(geometry => geometry.dispose())
  return merged
}

function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z)
}

function cylinder(rTop: number, rBottom: number, h: number, x: number, y: number, z: number, segments = 14) {
  return new THREE.CylinderGeometry(rTop, rBottom, h, segments).translate(x, y, z)
}

function plain(geometry: THREE.BufferGeometry | null, material: THREE.Material, parent: THREE.Object3D, name: string) {
  if (!geometry) {
    material.dispose()
    return null
  }
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = name
  mesh.castShadow = false
  mesh.receiveShadow = false
  parent.add(mesh)
  return mesh
}

function vertexColorMaterial(options: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, ...options })
}

/** Cheap smooth 3D value noise (0..1) for world-space wear on props: one octave, eight hashes. */
const AGED_NOISE_GLSL = /* glsl */ `
  float agedHash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float agedNoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(agedHash(i), agedHash(i + vec3(1, 0, 0)), f.x), mix(agedHash(i + vec3(0, 1, 0)), agedHash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(agedHash(i + vec3(0, 0, 1)), agedHash(i + vec3(1, 0, 1)), f.x), mix(agedHash(i + vec3(0, 1, 1)), agedHash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }`

/** World position for a fragment shader (adds `vAgedWorld`). */
function withAgedWorld(vertexShader: string) {
  return `varying vec3 vAgedWorld;\n${vertexShader}`.replace(
    '#include <begin_vertex>',
    '#include <begin_vertex>\n  vAgedWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;'
  )
}

/**
 * A rug that has lived under a card table: the braid's print repeat is broken by
 * faded and grubby patches a stride or two across, and the ring the chairs scrape
 * back and forth over (about 4.6 to 6.4 from the table's centre) is flattened,
 * paler and less fuzzy. World-space, no textures, same draw.
 */
const RUG_YARN = { value: 1 }
/** 1 = specular antialiasing on the paneling's grooves (0 for an A/B). */
const PANEL_SPECULAR_AA = { value: 1 }

/**
 * The 1024 bake stretches across a 9-unit rug (about 2 cm a texel), so near the
 * camera the braid went to mush. The shader redraws the same braid analytically
 * (rings, strands and lobes exactly as generateRug lays them out) as crisp crevices
 * and ply lines over the bake, and fades that out once a lobe is only a few pixels.
 */
const RUG_YARN_GLSL = /* glsl */ `
      #ifdef USE_MAP
      if (uRugYarn > 0.0) {
        vec2 rugP = (vMapUv - 0.5) * vec2(1.0, -1.0);
        float rugQ = min(33.999, length(rugP) * 68.0);
        float rugRing = floor(rugQ);
        float rugAcross = rugQ - rugRing;
        float rugLobes = max(6.0, floor(6.2831853 * ((rugRing + 0.5) / 34.0) * 512.0 / 60.0 + 0.5) * 3.0);
        float rugTurn = (atan(rugP.y, rugP.x) / 6.2831853 + 0.5) * rugLobes;
        float rugSide = step(0.5, rugAcross);
        float rugLocal = rugSide > 0.5 ? (rugAcross - 0.5) * 2.0 : rugAcross * 2.0;
        float rugLobeCoord = rugTurn + rugSide * 0.5 + (rugLocal - 0.5) * mix(-0.55, 0.55, rugSide);
        float rugT = fract(rugLobeCoord);
        // Rings per pixel: past ~0.3 a strand is a few pixels wide and the detail would only crawl.
        float rugPx = length(fwidth(rugP)) * 68.0;
        float rugFade = (1.0 - smoothstep(0.08, 0.3, rugPx)) * uRugYarn;
        float rugCrevice = smoothstep(0.0, 0.32, sin(3.14159 * rugT)) * smoothstep(0.0, 0.3, sin(3.14159 * rugLocal));
        float rugPly = 0.5 + 0.5 * sin(6.2831853 * (rugLobeCoord * 4.0 + rugLocal * 1.3));
        float rugFibre = agedNoise(vec3(rugLobeCoord * 9.0, rugLocal * 4.0, rugRing * 3.1));
        float rugYarn = mix(0.8, 1.0, rugCrevice) * (0.9 + 0.14 * rugPly) * (0.9 + 0.2 * rugFibre);
        diffuseColor.rgb *= mix(1.0, rugYarn, rugFade);
      }
      #endif`

function ageRug(material: THREE.MeshPhysicalMaterial) {
  material.userData.rugYarn = RUG_YARN
  material.onBeforeCompile = shader => {
    shader.uniforms.uRugYarn = RUG_YARN
    shader.vertexShader = withAgedWorld(shader.vertexShader)
    shader.fragmentShader = /* glsl */ `varying vec3 vAgedWorld;
      uniform float uRugYarn;
      ${AGED_NOISE_GLSL}
      ${shader.fragmentShader}`
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
      ${RUG_YARN_GLSL}
      float rugPatch = agedNoise(vec3(vAgedWorld.xz * 0.55, 1.7));
      float rugFine = agedNoise(vec3(vAgedWorld.xz * 2.3, 5.1));
      float rugRadius = length(vAgedWorld.xz * vec2(1.0, 1.25));
      float rugScuff = smoothstep(4.3, 5.2, rugRadius) * (1.0 - smoothstep(6.0, 7.0, rugRadius)) * (0.5 + 0.5 * rugFine);
      diffuseColor.rgb *= 0.82 + 0.3 * rugPatch;
      vec3 rugGrey = vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
      diffuseColor.rgb = mix(diffuseColor.rgb, rugGrey * 1.1, 0.3 * rugScuff);`
      )
      .replace(
        '#include <lights_physical_fragment>',
        /* glsl */ `#include <lights_physical_fragment>
      #ifdef USE_SHEEN
        material.sheenColor *= 1.0 - 0.5 * rugScuff;
      #endif`
      )
  }
  material.customProgramCacheKey = () => 'basement-rug-aged-v2'
}

/**
 * Old appliance enamel (fridge, washer and dryer, water heater, cooler, door): the
 * clear coat no longer reads as one clean factory gloss. World-space noise breaks the
 * coat's reflection into duller and brighter patches, the paint is a little yellowed
 * and grubby in places, and everything is scuffed and dusty toward the floor. All in
 * the one existing draw; no textures.
 */
function createAgedEnamelMaterial() {
  const material = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.4,
    metalness: 0,
    clearcoat: 0.9,
    clearcoatRoughness: 0.14,
    envMapIntensity: 0.7,
  })
  const floor = BASEMENT_FLOOR_Y.toFixed(3)
  material.onBeforeCompile = shader => {
    shader.vertexShader = withAgedWorld(shader.vertexShader)
    shader.fragmentShader = /* glsl */ `varying vec3 vAgedWorld;
      ${AGED_NOISE_GLSL}
      ${shader.fragmentShader}`
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
      float agedLow = 1.0 - smoothstep(${floor} + 0.04, ${floor} + 1.2, vAgedWorld.y);
      float agedPatch = agedNoise(vAgedWorld * 2.1);
      float agedFine = agedNoise(vAgedWorld * 8.5 + 3.7);
      diffuseColor.rgb *= 0.93 + 0.1 * agedPatch;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.0, 0.95, 0.85), 0.4 * agedPatch);
      diffuseColor.rgb *= 1.0 - 0.3 * agedLow * (0.55 + 0.45 * agedFine);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor + 0.2 * (agedPatch - 0.5) + 0.08 * (agedFine - 0.5) + 0.25 * agedLow, 0.08, 1.0);`
      )
      .replace(
        '#include <lights_physical_fragment>',
        /* glsl */ `#include <lights_physical_fragment>
      #ifdef USE_CLEARCOAT
        material.clearcoatRoughness = clamp(material.clearcoatRoughness + 0.22 * agedPatch * agedPatch + 0.1 * agedFine + 0.3 * agedLow, 0.0, 1.0);
        material.clearcoat *= 1.0 - 0.4 * agedLow;
      #endif`
      )
  }
  material.customProgramCacheKey = () => 'basement-aged-enamel-v1'
  return material
}

/** 1 = printed-paper, sisal and felt detail on the wall art (0 for an A/B). */
const WALL_ART_CRAFT = { value: 1 }

function atlasRectGlsl(rect: AtlasRect) {
  const s = BASEMENT_ATLAS_SIZE
  return `vec4(${(rect.x / s).toFixed(5)}, ${(rect.y / s).toFixed(5)}, ${(rect.w / s).toFixed(5)}, ${(rect.h / s).toFixed(5)})`
}

/**
 * The wall art read as flat stickers: one even print colour and one gloss. Here each
 * piece gets the stuff it is made of, from its rect in the atlas: posters and the
 * calendar are paper (fibre grain, a slow fade, tea-stained foxing and grime toward the
 * edges, satin ink over matte stock); the pennant is felt (fuzzy, dead matte); the
 * dartboard is sisal (radial bristle ends, dark pinholes, the treble-20 bed worn pale
 * and the bull grubby). Same draw, no textures.
 */
function ageWallArt(material: THREE.MeshStandardMaterial) {
  material.userData.wallArt = WALL_ART_CRAFT
  material.onBeforeCompile = shader => {
    shader.uniforms.uWallArt = WALL_ART_CRAFT
    shader.vertexShader = withAgedWorld(shader.vertexShader)
    shader.fragmentShader = /* glsl */ `varying vec3 vAgedWorld;
      uniform float uWallArt;
      ${AGED_NOISE_GLSL}
      // Local 0..1 coordinates inside an atlas rect (x, y-down, w, h); outside -> negative.
      vec2 artLocal(vec2 uv, vec4 rect) {
        vec2 p = vec2(uv.x, 1.0 - uv.y);
        vec2 l = (p - rect.xy) / rect.zw;
        return (l.x >= 0.0 && l.x <= 1.0 && l.y >= 0.0 && l.y <= 1.0) ? l : vec2(-1.0);
      }
      ${shader.fragmentShader}`
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
      float artPaper = 0.0;
      float artFelt = 0.0;
      float artSisal = 0.0;
      float artRough = 0.0;
      #ifdef USE_MAP
      if (uWallArt > 0.0) {
        vec2 artUv = vMapUv;
        // Atlas texels under one screen pixel: fine detail fades out before it can alias
        // (a poster is ~120 px wide from the seat; at that size only the low-frequency wear stays).
        float artTexPx = max(length(fwidth(artUv)) * ${BASEMENT_ATLAS_SIZE.toFixed(1)}, 1e-4);
        vec2 la = artLocal(artUv, ${atlasRectGlsl(BASEMENT_ATLAS.posterA)});
        vec2 lb = artLocal(artUv, ${atlasRectGlsl(BASEMENT_ATLAS.posterB)});
        vec2 lc = artLocal(artUv, ${atlasRectGlsl(BASEMENT_ATLAS.calendar)});
        vec2 lp = artLocal(artUv, ${atlasRectGlsl(BASEMENT_ATLAS.pennant)});
        vec2 ld = artLocal(artUv, ${atlasRectGlsl(BASEMENT_ATLAS.dartboard)});
        vec2 lpaper = la.x >= 0.0 ? la : lb.x >= 0.0 ? lb : lc;
        float grain = mix(0.5, agedNoise(vec3(artUv * 1400.0, 1.3)), 1.0 - smoothstep(0.35, 0.9, artTexPx * 1.37));
        float blot = agedNoise(vec3(vAgedWorld * 3.1));
        float blotFine = agedNoise(vec3(vAgedWorld * 11.0 + 4.2));
        if (lpaper.x >= 0.0) {
          artPaper = uWallArt;
          // Distance to the sheet's edge (0 at the edge, 0.5 in the middle).
          vec2 e = min(lpaper, 1.0 - lpaper);
          float edge = 1.0 - smoothstep(0.0, 0.09, min(e.x, e.y * 1.35));
          vec3 ink = diffuseColor.rgb;
          float luma = dot(ink, vec3(0.2126, 0.7152, 0.0722));
          // Years under a bare bulb: the ink fades and the stock goes warm.
          ink = mix(ink, vec3(luma) * vec3(1.06, 1.0, 0.86), 0.16);
          ink *= 0.94 + 0.1 * grain;
          float foxing = smoothstep(0.55, 0.85, blot) * (0.45 + 0.55 * blotFine);
          ink = mix(ink, ink * vec3(0.84, 0.72, 0.55), 0.5 * foxing + 0.55 * edge * (0.5 + 0.5 * blotFine));
          diffuseColor.rgb = mix(diffuseColor.rgb, ink, uWallArt);
          // Ink is a touch more satin than the stock it sits on.
          artRough = (0.1 * (1.0 - luma) - 0.06) + 0.1 * edge + 0.06 * (grain - 0.5);
        } else if (lp.x >= 0.0) {
          artFelt = uWallArt;
          float fuzz = mix(0.5, agedNoise(vec3(artUv * 900.0, 7.7)), 1.0 - smoothstep(0.35, 0.9, artTexPx * 0.88)) * 0.6
            + mix(0.5, agedNoise(vec3(artUv * 2600.0, 2.1)), 1.0 - smoothstep(0.35, 0.9, artTexPx * 2.54)) * 0.4;
          diffuseColor.rgb *= mix(1.0, 0.82 + 0.3 * fuzz, uWallArt);
          artRough = 0.2;
        } else if (ld.x >= 0.0) {
          artSisal = uWallArt;
          vec2 q = ld * 2.0 - 1.0;
          float rr = length(q);
          float ang = atan(q.y, q.x);
          // Bristle ends packed radially: fine noise across the angle, long along the radius.
          float perAtlas = 1024.0 / 180.0 / max(rr, 0.2);
          float bristle = mix(0.5, agedNoise(vec3(ang * 160.0, rr * 9.0, 3.3)), 1.0 - smoothstep(0.35, 0.9, artTexPx * 160.0 * perAtlas / 1024.0)) * 0.65
            + mix(0.5, agedNoise(vec3(ang * 420.0, rr * 30.0, 8.1)), 1.0 - smoothstep(0.35, 0.9, artTexPx * 420.0 * perAtlas / 1024.0)) * 0.35;
          float holes = smoothstep(0.84, 0.9, agedNoise(vec3(ld * 520.0, 5.5))) * (1.0 - smoothstep(0.35, 0.9, artTexPx * 1.44));
          // Treble 20 (straight up, the trebles ring) and the bull take the most darts.
          float up = smoothstep(0.22, 0.0, abs(ang - 1.5708)) * smoothstep(0.5, 0.58, rr) * (1.0 - smoothstep(0.64, 0.72, rr));
          float bull = 1.0 - smoothstep(0.03, 0.12, rr);
          vec3 board = diffuseColor.rgb * (0.78 + 0.4 * bristle);
          board *= 1.0 - 0.45 * holes * (0.6 + 0.4 * up);
          board = mix(board, vec3(dot(board, vec3(0.3333))) * vec3(1.12, 1.05, 0.9), 0.35 * up);
          board *= 1.0 - 0.25 * bull * blotFine;
          diffuseColor.rgb = mix(diffuseColor.rgb, board, uWallArt);
          artRough = 0.15;
        }
      }
      #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor + artRough * uWallArt, 0.3, 1.0);`
      )
  }
  material.customProgramCacheKey = () => 'basement-wall-art-v2'
  return material
}

/** Remaps a plane's UVs onto a rect of a square atlas (rect y runs down from the top). */
function atlasUv(geometry: THREE.BufferGeometry, rect: AtlasRect, size = BASEMENT_ATLAS_SIZE) {
  const uv = geometry.getAttribute('uv')
  for (let index = 0; index < uv.count; index += 1) {
    uv.setXY(
      index,
      (rect.x + uv.getX(index) * rect.w) / size,
      1 - (rect.y + (1 - uv.getY(index)) * rect.h) / size
    )
  }
  uv.needsUpdate = true
  return geometry
}

function circleAtlasUv(geometry: THREE.CircleGeometry, rect: AtlasRect, size = BASEMENT_ATLAS_SIZE) {
  const radius = geometry.parameters.radius
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  for (let index = 0; index < uv.count; index += 1) {
    const u = position.getX(index) / (radius * 2) + 0.5
    const v = position.getY(index) / (radius * 2) + 0.5
    uv.setXY(index, (rect.x + u * rect.w) / size, 1 - (rect.y + (1 - v) * rect.h) / size)
  }
  uv.needsUpdate = true
  return geometry
}

/** Seeded points for twinkles; deterministic so the set looks the same each switch. */
function seeded(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

const TWINKLE_VERTEX = /* glsl */ `
  attribute float phase;
  uniform float time;
  uniform float size;
  uniform float speed;
  uniform float base;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float tw = pow(max(0.0, sin(time * speed + phase * 6.2831)), 6.0);
    vAlpha = base + (1.0 - base) * tw;
    gl_PointSize = clamp(size * (0.55 + 0.9 * tw) / max(0.5, -mv.z), 2.0, 46.0);
  }
`

const TWINKLE_FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 color;
  varying float vAlpha;
  void main() {
    float a = texture2D(map, gl_PointCoord).a;
    gl_FragColor = vec4(color * a * vAlpha, 1.0);
  }
`

/** Additive twinkling sprites in one draw call. */
function createTwinklePoints(
  positions: Float32Array,
  options: { map: THREE.Texture; color: string; size: number; speed: number; base: number; seed: number },
  name: string
) {
  const count = positions.length / 3
  const random = seeded(options.seed)
  const phases = new Float32Array(count)
  for (let index = 0; index < count; index += 1) phases[index] = random()
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('phase', new THREE.BufferAttribute(phases, 1))
  const uniforms = {
    time: { value: 0 },
    size: { value: options.size },
    speed: { value: options.speed },
    base: { value: options.base },
    map: { value: options.map },
    color: { value: new THREE.Color(options.color) },
  }
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: TWINKLE_VERTEX,
    fragmentShader: TWINKLE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  const points = new THREE.Points(geometry, material)
  points.name = name
  points.frustumCulled = false
  points.renderOrder = 6
  points.onBeforeRender = () => { uniforms.time.value = themeClock() }
  return points
}

const CONE_VERTEX = /* glsl */ `
  varying float vHeight;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vHeight = position.y;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`

const CONE_FRAGMENT = /* glsl */ `
  uniform vec3 color;
  uniform float intensity;
  uniform float height;
  uniform float time;
  uniform float flicker;
  varying float vHeight;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    float along = clamp(-vHeight / height, 0.0, 1.0);
    float edge = smoothstep(0.0, 0.65, abs(dot(vNormal, vView)));
    float fade = smoothstep(0.0, 0.06, along) * (1.0 - smoothstep(0.5, 0.95, along));
    float wobble = 1.0 + flicker * (0.5 * sin(time * 31.0) + 0.5 * sin(time * 13.0 + 1.7));
    gl_FragColor = vec4(color * intensity * edge * fade * wobble, 1.0);
  }
`

/** A soft additive light cone from an apex at the group origin straight down. */
function createLightCone(color: string, intensity: number, height: number, radius: number, flicker: number) {
  const geometry = new THREE.CylinderGeometry(0.1, radius, height, 40, 1, true)
  geometry.translate(0, -height / 2, 0)
  const uniforms = {
    color: { value: new THREE.Color(color) },
    intensity: { value: intensity },
    height: { value: height },
    time: { value: 0 },
    flicker: { value: flicker },
  }
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: CONE_VERTEX,
    fragmentShader: CONE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'theme-light-cone'
  mesh.renderOrder = 5
  mesh.onBeforeRender = () => {
    uniforms.time.value = themeClock()
    // Reduced motion: a steady cone, no flicker.
    uniforms.flicker.value = reducedMotion() ? 0 : flicker
  }
  return mesh
}

function createGlowSprite(texture: THREE.Texture, scale: number, name: string) {
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  })
  const sprite = new THREE.Sprite(material)
  sprite.scale.set(scale, scale, 1)
  sprite.name = name
  sprite.renderOrder = 6
  return sprite
}

function createFloorPool(texture: THREE.Texture, width: number, depth: number, x: number, z: number, name: string) {
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    color: new THREE.Color(1, 1, 1),
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), material)
  mesh.rotation.x = -Math.PI / 2
  mesh.position.set(x, -1.972, z)
  mesh.renderOrder = 1
  mesh.name = name
  return mesh
}

function createBuild(): ThemeBuild {
  const group = new THREE.Group()
  group.name = THEME_GROUP_NAMES.root
  const decor = new THREE.Group()
  decor.name = THEME_GROUP_NAMES.decor
  const fx = new THREE.Group()
  fx.name = THEME_GROUP_NAMES.fx
  group.add(decor, fx)
  return { group, decor, fx, neonMaterials: [], textures: [] }
}

// ---------------------------------------------------------------------------
// Basement

/** Basement room shell coordinates (see DesktopPokerRoom3D createRoom). */
const BASEMENT_WALL_Z = -9.45
const BASEMENT_SIDE_X = 12.38
const BASEMENT_FLOOR_Y = -2
const BASEMENT_CEILING_Y = 7.6
/** World units per trim-wood texture tile. */
const TRIM_UV_SCALE = 0.5

function rounded(w: number, h: number, d: number, radius: number, x: number, y: number, z: number, segments = 3) {
  return new RoundedBoxGeometry(w, h, d, segments, radius).translate(x, y, z)
}

/**
 * World-scaled box-projection UVs: each vertex takes the two world axes
 * across its dominant normal, so a long baseboard gets long grain instead of
 * one stretched texture tile.
 */
function boxUv(geometry: THREE.BufferGeometry, scale = TRIM_UV_SCALE) {
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const uv = new Float32Array(position.count * 2)
  for (let index = 0; index < position.count; index += 1) {
    const ax = Math.abs(normal.getX(index))
    const ay = Math.abs(normal.getY(index))
    const az = Math.abs(normal.getZ(index))
    const x = position.getX(index)
    const y = position.getY(index)
    const z = position.getZ(index)
    let u: number
    let v: number
    if (ax >= ay && ax >= az) { u = z; v = y } else if (ay >= az) { u = x; v = z } else { u = x; v = y }
    uv[index * 2] = u * scale
    uv[index * 2 + 1] = v * scale
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return geometry
}

/** A moulding profile (x = out from the wall, y = up) extruded along `length`. */
function moulding(points: (shape: THREE.Shape) => void, length: number) {
  const shape = new THREE.Shape()
  points(shape)
  return new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false, curveSegments: 6 })
}

/** The basement's fourth wall (behind the hero seat), and where its paneled part starts. */
const BASEMENT_FRONT_Z = 11
const BASEMENT_BLOCK_END_X = -5.2

/** Runs a moulding along the back wall, both side walls and the paneled part of the front wall at height `y`. */
function mouldingRun(points: (shape: THREE.Shape) => void, y: number) {
  const along = BASEMENT_SIDE_X * 2
  const depth = BASEMENT_FRONT_Z - BASEMENT_WALL_Z
  const front = BASEMENT_SIDE_X - BASEMENT_BLOCK_END_X
  return [
    moulding(points, along).rotateY(-Math.PI / 2).translate(along / 2, y, BASEMENT_WALL_Z),
    moulding(points, depth).translate(-BASEMENT_SIDE_X, y, BASEMENT_WALL_Z),
    moulding(points, depth).rotateY(Math.PI).translate(BASEMENT_SIDE_X, y, BASEMENT_WALL_Z + depth),
    moulding(points, front).rotateY(Math.PI / 2).translate(BASEMENT_BLOCK_END_X, y, BASEMENT_FRONT_Z),
  ]
}

/** Per-vertex colour split at a height: `below` up to `split`, `above` past it (a can's paint and its lid). */
function splitColor(geometry: THREE.BufferGeometry, split: number, below: THREE.ColorRepresentation, above: THREE.ColorRepresentation) {
  const position = geometry.getAttribute('position')
  const low = new THREE.Color(below)
  const high = new THREE.Color(above)
  const colors = new Float32Array(position.count * 3)
  for (let index = 0; index < position.count; index += 1) {
    const tint = position.getY(index) > split ? high : low
    colors[index * 3] = tint.r
    colors[index * 3 + 1] = tint.g
    colors[index * 3 + 2] = tint.b
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/** A 12 oz can profile (origin at its base): domed foot, straight wall, necked shoulder and rolled rim. */
const CAN_PROFILE = [
  [0, 0.014], [0.048, 0.002], [0.058, 0], [0.064, 0.012], [0.065, 0.024], [0.065, 0.2],
  [0.06, 0.218], [0.054, 0.229], [0.0545, 0.238], [0.051, 0.24], [0.046, 0.236], [0, 0.236],
].map(([r, y]) => new THREE.Vector2(r!, y!))

/**
 * Translucent quads that darken toward one edge (vertex alpha), for the
 * ambient occlusion in the room's inside corners. Two bands per strip so the
 * falloff is soft rather than linear.
 */
interface OcclusionStrip { origin: THREE.Vector3; along: THREE.Vector3; across: THREE.Vector3; alpha: number; flat?: boolean }

function occlusionGeometry(strips: readonly OcclusionStrip[]) {
  const positions: number[] = []
  const colors: number[] = []
  const corner = new THREE.Vector3()
  for (const strip of strips) {
    const bands: Array<[number, number, number, number]> = strip.flat
      ? [[0, 1, strip.alpha, strip.alpha]]
      : [[0, 0.32, strip.alpha, strip.alpha * 0.38], [0.32, 1, strip.alpha * 0.38, 0]]
    for (const [t0, t1, a0, a1] of bands) {
      const quad: Array<[number, number, number]> = [[0, t0, a0], [1, t0, a0], [1, t1, a1], [0, t0, a0], [1, t1, a1], [0, t1, a1]]
      for (const [s, t, alpha] of quad) {
        corner.copy(strip.origin).addScaledVector(strip.along, s).addScaledVector(strip.across, t)
        positions.push(corner.x, corner.y, corner.z)
        colors.push(0, 0, 0, alpha)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4))
  return geometry
}

/** Contact shadow pad on the floor under a box footprint: solid core, soft fringe. */
function contactPad(x: number, z: number, w: number, d: number, spread: number, alpha: number, core = false): OcclusionStrip[] {
  const y = BASEMENT_FLOOR_Y + 0.013
  const v = (px: number, pz: number) => new THREE.Vector3(px, y, pz)
  const x0 = x - w / 2
  const x1 = x + w / 2
  const z0 = z - d / 2
  const z1 = z + d / 2
  return [
    // Under open furniture (legs, not a plinth) the footprint itself is dark too.
    ...(core ? [{ origin: v(x0, z0), along: new THREE.Vector3(w, 0, 0), across: new THREE.Vector3(0, 0, d), alpha, flat: true }] : []),
    { origin: v(x0, z0), along: new THREE.Vector3(w, 0, 0), across: new THREE.Vector3(0, 0, -spread), alpha },
    { origin: v(x0, z1), along: new THREE.Vector3(w, 0, 0), across: new THREE.Vector3(0, 0, spread), alpha },
    { origin: v(x0, z0), along: new THREE.Vector3(0, 0, d), across: new THREE.Vector3(-spread, 0, 0), alpha },
    { origin: v(x1, z0), along: new THREE.Vector3(0, 0, d), across: new THREE.Vector3(spread, 0, 0), alpha },
  ]
}

/**
 * Soft shadow a wall-hung piece (frame, sign board, TV) throws on the back wall
 * under the bare bulb, which hangs above and in front of the wall near x 0: mostly
 * down, a little away from the bulb's side, barely up. Edges given are the piece's
 * outer edges; `depth` is how far it stands off the wall.
 */
function wallHangShadow(x: number, y: number, w: number, h: number, depth: number, wallZ: number): OcclusionStrip[] {
  const z = wallZ + 0.007
  const v = (px: number, py: number) => new THREE.Vector3(px, py, z)
  const spread = Math.min(0.3, 0.06 + depth * 2.2)
  const away = x < 0 ? -1 : 1
  const x0 = x - w / 2
  const x1 = x + w / 2
  const y0 = y - h / 2
  const y1 = y + h / 2
  return [
    { origin: v(x0 - spread * 0.4, y0), along: new THREE.Vector3(w + spread * 0.8, 0, 0), across: new THREE.Vector3(0, -spread * 1.8, 0), alpha: 0.55 },
    { origin: away < 0 ? v(x0, y0) : v(x1, y0), along: new THREE.Vector3(0, h, 0), across: new THREE.Vector3(away * spread, 0, 0), alpha: 0.38 },
    { origin: away < 0 ? v(x1, y0) : v(x0, y0), along: new THREE.Vector3(0, h, 0), across: new THREE.Vector3(-away * spread * 0.6, 0, 0), alpha: 0.16 },
    { origin: v(x0, y1), along: new THREE.Vector3(w, 0, 0), across: new THREE.Vector3(0, spread * 0.5, 0), alpha: 0.12 },
  ]
}

/** The merge buckets the basement builders share (one draw call per bucket). */
interface BasementKit {
  build: ThemeBuild
  matte: ColoredPart[]
  cans: ColoredPart[]
  enamel: ColoredPart[]
  metal: ColoredPart[]
  /** Shell woodwork (stays in the chill room). */
  trim: ColoredPart[]
  /** Prop woodwork (hides with the decor). */
  trimDecor: ColoredPart[]
  /** Painted cinder block (borrows the slab's relief maps). */
  blocks: ColoredPart[]
  /** Upholstery and cloth (sheen). */
  fabric: ColoredPart[]
  /** Unlit, over-bright, vertex coloured: window sky, the light behind the door, the TV screen. */
  lit: ColoredPart[]
  /** Additive soft quads (radial texture x vertex colour): light spill. */
  glows: ColoredPart[]
  strips: OcclusionStrip[]
  decorStrips: OcclusionStrip[]
}

/** An over-bright colour for the unlit and additive buckets (THREE.Color keeps values above 1). */
function hot(color: string, gain: number) {
  return new THREE.Color(color).multiplyScalar(gain)
}

/** A quad facing +z, +x, -x, -z or up, centred at (x, y, z). */
function facing(w: number, h: number, x: number, y: number, z: number, face: '+z' | '-z' | '+x' | '-x' | 'up', segments = 1) {
  const plane = new THREE.PlaneGeometry(w, h, segments, segments)
  if (face === '-z') plane.rotateY(Math.PI)
  else if (face === '+x') plane.rotateY(Math.PI / 2)
  else if (face === '-x') plane.rotateY(-Math.PI / 2)
  else if (face === 'up') plane.rotateX(-Math.PI / 2)
  return plane.translate(x, y, z)
}

// ---- Paneling sheets ---------------------------------------------------------

/** World width of one 4x8 paneling sheet, and the paneling tile's size on the wall. */
const PANEL_SHEET = 2.7
const PANEL_TILE_W = 6.4
const PANEL_TILE_H = 10
/** The back wall's map repeat (tableThemes basement shell): sheet UVs are divided by it. */
const PANEL_REPEAT: readonly [number, number] = [5, 1.4]

interface PanelRun {
  /** Bottom-left corner as seen from inside the room. */
  origin: THREE.Vector3
  /** Unit vector to the right as seen from inside. */
  along: THREE.Vector3
  normal: THREE.Vector3
  length: number
  /** Skip seam battens whose position falls in these [from, to] ranges along the run (door openings). */
  noBatten?: ReadonlyArray<readonly [number, number]>
}

/**
 * Real paneling comes in 4x8 sheets, so the wall is rebuilt from them: each
 * sheet samples the paneling texture at its own offset (and some mirrored), so
 * knots and cathedral arches never line up in a visible repeat; a few sheets
 * are older and darker or newer and paler, single boards inside a sheet are
 * swapped for darker or lighter ones exactly between grooves, and a stained
 * batten covers every sheet seam. One draw call; the maps are the ones the
 * theme already painted onto the back wall (shared by themeApply).
 */
function buildPanelingSheets(kit: BasementKit, runs: readonly PanelRun[]) {
  const edges = basementPanelingBoardEdges()
  const random = seeded(0x5ee7)
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const colors: number[] = []
  const height = BASEMENT_CEILING_Y - BASEMENT_FLOOR_Y
  const vTop = height / PANEL_TILE_H / PANEL_REPEAT[1]
  const point = new THREE.Vector3()
  const inset = 0.0025
  for (const run of runs) {
    let sheetIndex = 0
    for (let start = 0; start < run.length - 1e-3; start += PANEL_SHEET, sheetIndex += 1) {
      const width = Math.min(PANEL_SHEET, run.length - start)
      const offset = random()
      const mirror = random() < 0.45
      const pick = random()
      const sheetTone = pick < 0.13 ? 0.8 : pick < 0.24 ? 1.09 : 0.93 + random() * 0.1
      const tileAt = (t: number) => offset + (mirror ? width - t : t) / PANEL_TILE_W
      const lo = Math.min(tileAt(0), tileAt(width))
      const hi = Math.max(tileAt(0), tileAt(width))
      const cuts = [0, width]
      for (let n = Math.floor(lo); n <= Math.ceil(hi); n += 1) {
        for (const edge of edges) {
          const c = n + edge
          if (c <= lo + 1e-4 || c >= hi - 1e-4) continue
          const t = (c - offset) * PANEL_TILE_W
          cuts.push(mirror ? width - t : t)
        }
      }
      cuts.sort((a, b) => a - b)
      for (let k = 0; k < cuts.length - 1; k += 1) {
        const t0 = cuts[k]!
        const t1 = cuts[k + 1]!
        if (t1 - t0 < 1e-3) continue
        const roll = random()
        const board = roll < 0.09 ? 0.74 : roll < 0.15 ? 1.13 : 0.96 + random() * 0.07
        const tone = sheetTone * board
        // Older boards go a little redder and darker, newer ones a little yellower.
        const r = tone
        const g = tone * (board < 0.9 ? 0.94 : 1)
        const b = tone * (board < 0.9 ? 0.86 : board > 1.05 ? 0.93 : 1)
        const corners: Array<[number, number]> = [[t0, 0], [t1, 0], [t1, 1], [t0, 0], [t1, 1], [t0, 1]]
        for (const [t, up] of corners) {
          point.copy(run.origin).addScaledVector(run.along, start + t).addScaledVector(run.normal, inset)
          point.y += up * height
          positions.push(point.x, point.y, point.z)
          normals.push(run.normal.x, run.normal.y, run.normal.z)
          uvs.push(tileAt(t) / PANEL_REPEAT[0], up * vTop)
          colors.push(r, g, b)
        }
      }
      // Stained batten over the seam to the next sheet.
      const seam = start + width
      if (seam < run.length - 0.05 && !(run.noBatten ?? []).some(([from, to]) => seam > from && seam < to)) {
        point.copy(run.origin).addScaledVector(run.along, seam).addScaledVector(run.normal, 0.009)
        const batten = new THREE.BoxGeometry(
          Math.abs(run.along.x) * 0.075 + Math.abs(run.normal.x) * 0.014,
          height - 0.4,
          Math.abs(run.along.z) * 0.075 + Math.abs(run.normal.z) * 0.014
        ).translate(point.x, BASEMENT_FLOOR_Y + 0.285 + (height - 0.4) / 2, point.z)
        kit.trim.push([boxUv(batten), '#6a4528'])
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    // A satin varnish over the veneer (multiplies the paneling's baked roughness): the
    // bulb now draws soft vertical sheens down the boards instead of one dead matte sheet.
    // Below ~0.5 the groove edges sparkle as hard white hairlines on the side walls.
    roughness: 0.64,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })
  // Boards were swapped over the years: the darker, older ones (lower vertex tone) have
  // lost their varnish and read duller, the newer pale ones a little glossier.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      /* glsl */ `#include <roughnessmap_fragment>
      #ifdef USE_COLOR
        roughnessFactor = clamp(roughnessFactor * (1.0 + 0.75 * (0.97 - vColor.r)), 0.0, 1.0);
      #endif`
    ).replace(
      '#include <lights_physical_fragment>',
      // Specular antialiasing on the normal map: where the shading normal swings within
      // a pixel (groove walls seen edge-on down the side walls) the varnish widens its
      // lobe instead of lighting single-pixel white hairlines that crawl as the head moves.
      /* glsl */ `{
        vec3 panDx = dFdx(normal);
        vec3 panDy = dFdy(normal);
        float panVar = 0.5 * (dot(panDx, panDx) + dot(panDy, panDy));
        roughnessFactor = sqrt(min(1.0, roughnessFactor * roughnessFactor + min(2.0 * panVar, 0.3) * uPanelAa));
      }
      #include <lights_physical_fragment>`
    )
    shader.uniforms.uPanelAa = PANEL_SPECULAR_AA
    shader.fragmentShader = `uniform float uPanelAa;\n${shader.fragmentShader}`
  }
  material.userData.panelAa = PANEL_SPECULAR_AA
  material.customProgramCacheKey = () => 'basement-paneling-varnish-v2'
  // themeApply copies the back wall's freshly painted paneling maps, dye and reflection in.
  material.userData.shellMaps = { from: 'backWall', keys: ['map', 'normalMap', 'roughnessMap', 'color', 'envMapIntensity'] }
  const mesh = plain(geometry, material, kit.build.group, 'theme-paneling-sheets')
  if (mesh) mesh.receiveShadow = true
}

// ---- The back half of the basement (behind the hero seat) --------------------

/**
 * The fourth wall and everything against it: painted cinder block with a
 * little high window glowing night blue over the washer and dryer, a water
 * heater in the corner, a corduroy couch and an old TV on the paneled part,
 * and a staircase up to a landing whose door is ajar with warm light leaking
 * round it, storage under the landing and boxes under the stairs.
 */
function buildBasementBackHalf(kit: BasementKit) {
  const { matte, enamel, metal, trim, trimDecor, blocks, fabric, lit, glows, strips, decorStrips } = kit
  const floor = BASEMENT_FLOOR_Y
  const ceilingY = BASEMENT_CEILING_Y
  const frontZ = BASEMENT_FRONT_Z
  const random = seeded(0xb10c)

  // ---- Cinder block section (left of the front wall) ------------------------
  const blockFace = frontZ - 0.16
  const blockLeft = -BASEMENT_SIDE_X
  const blockRight = BASEMENT_BLOCK_END_X
  const sky = { x: -7.8, y: 6.45, w: 1.7, h: 0.78 }
  matte.push([facing(blockRight - blockLeft, ceilingY - floor, (blockLeft + blockRight) / 2, (floor + ceilingY) / 2, frontZ - 0.01, '-z'), '#2e2b27'])
  const course = 0.45
  const blockLength = 0.9
  const joint = 0.024
  for (let row = 0; floor + row * course < ceilingY; row += 1) {
    const y0 = floor + row * course
    const y1 = Math.min(ceilingY, y0 + course)
    for (let x = blockLeft - (row % 2 ? blockLength / 2 : 0); x < blockRight; x += blockLength) {
      const x0 = Math.max(blockLeft, x)
      const x1 = Math.min(blockRight, x + blockLength)
      if (x1 - x0 < 0.05) continue
      const cx = (x0 + x1) / 2
      const cy = (y0 + y1) / 2
      if (Math.abs(cx - sky.x) < sky.w / 2 + 0.3 && Math.abs(cy - sky.y) < sky.h / 2 + 0.15) continue
      const tone = 0.9 + random() * 0.12
      const tint = new THREE.Color('#7f796d').multiplyScalar(tone)
      // Damp creeping up the bottom courses, and rust-brown run-off streaking down from the window.
      if (row < 3) tint.multiplyScalar(0.8 + row * 0.07)
      if (Math.abs(cx - sky.x) < 0.9 && cy < sky.y) tint.lerp(new THREE.Color('#6e604c'), 0.35 * Math.max(0, 1 - (sky.y - cy) / 6))
      const block = new THREE.BoxGeometry(x1 - x0 - joint, y1 - y0 - joint, 0.16).translate(cx, cy, blockFace + 0.08)
      blocks.push([boxUv(block, 1 / 40), tint])
    }
  }
  // Painted end board where the block meets the paneling.
  trim.push([boxUv(box(0.12, ceilingY - floor, 0.2, blockRight + 0.02, (floor + ceilingY) / 2, frontZ - 0.1)), '#6a4528'])

  // Little high window in its wooden buck: sill, frame, muntin, night-blue glass.
  {
    const { x, y, w, h } = sky
    const z = blockFace
    trimDecor.push([boxUv(box(w + 0.5, 0.12, 0.3, x, y - h / 2 - 0.12, z + 0.06)), '#7d7468'])
    trimDecor.push([boxUv(box(w + 0.5, 0.14, 0.18, x, y + h / 2 + 0.13, z + 0.08)), '#7d7468'])
    trimDecor.push([boxUv(box(0.14, h + 0.4, 0.18, x - w / 2 - 0.18, y, z + 0.08)), '#7d7468'])
    trimDecor.push([boxUv(box(0.14, h + 0.4, 0.18, x + w / 2 + 0.18, y, z + 0.08)), '#7d7468'])
    enamel.push([box(w + 0.04, 0.05, 0.05, x, y - h / 2, z + 0.12), '#d8d4ca'])
    enamel.push([box(w + 0.04, 0.05, 0.05, x, y + h / 2, z + 0.12), '#d8d4ca'])
    enamel.push([box(0.05, h, 0.05, x - w / 2, y, z + 0.12), '#d8d4ca'])
    enamel.push([box(0.05, h, 0.05, x + w / 2, y, z + 0.12), '#d8d4ca'])
    enamel.push([box(0.04, h, 0.04, x, y, z + 0.12), '#d8d4ca'])
    // Night sky: brighter near the top, a cooler, darker well at the bottom.
    const glass = facing(w, h, x, y, z + 0.14, '-z')
    const position = glass.getAttribute('position')
    const colors = new Float32Array(position.count * 3)
    const top = hot('#56719c', 0.42)
    const bottom = hot('#1a2436', 0.42)
    const mix = new THREE.Color()
    for (let index = 0; index < position.count; index += 1) {
      mix.copy(bottom).lerp(top, (position.getY(index) - (y - h / 2)) / h)
      colors.set([mix.r, mix.g, mix.b], index * 3)
    }
    glass.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    lit.push([glass, null])
    glows.push([facing(w + 2.6, h + 2.4, x, y - 0.3, z - 0.01, '-z'), hot('#4a6aa8', 0.2)])
    glows.push([facing(2.6, 3.8, x, floor + 0.02, z - 2.6, 'up'), hot('#3d5c96', 0.16)])
  }

  // ---- Water heater in the corner ------------------------------------------
  {
    const x = -10.95
    const z = frontZ - 0.16 - 0.75
    metal.push([cylinder(0.72, 0.72, 0.05, x, floor + 0.025, z, 24), '#8d8d88'])
    enamel.push([cylinder(0.6, 0.6, 0.22, x, floor + 0.16, z, 28), '#b8b2a4'])
    enamel.push([cylinder(0.58, 0.58, 3.6, x, floor + 2.07, z, 28), '#d6d0c2'])
    enamel.push([new THREE.LatheGeometry([[0.58, 0], [0.52, 0.09], [0.3, 0.16], [0, 0.18]].map(([r, h]) => new THREE.Vector2(r!, h!)), 28).translate(x, floor + 3.87, z), '#d0cabc'])
    metal.push([cylinder(0.13, 0.26, 0.22, x, floor + 4.2, z, 16), '#a2a5a6'])
    metal.push([cylinder(0.12, 0.12, ceilingY - (floor + 4.3), x, (ceilingY + floor + 4.3) / 2, z, 14), '#a2a5a6'])
    for (const dx of [-0.32, 0.32]) {
      metal.push([cylinder(0.035, 0.035, ceilingY - (floor + 3.9), x + dx, (ceilingY + floor + 3.9) / 2, z + 0.1, 8), '#b06e44'])
    }
    // Gas valve, T&P valve and its discharge pipe, the rating label.
    const fz = z - 0.6
    matte.push([rounded(0.24, 0.3, 0.14, 0.02, x, floor + 0.85, fz - 0.02, 2), '#1d1d1f'])
    matte.push([cylinder(0.05, 0.05, 0.05, 0, 0, 0, 10).rotateX(Math.PI / 2).translate(x, floor + 0.9, fz - 0.1), '#b02a22'])
    metal.push([box(0.08, 0.12, 0.08, x + 0.6, floor + 3.4, z), '#b8913e'])
    metal.push([cylinder(0.03, 0.03, 3.1, x + 0.66, floor + 1.85, z, 8), '#b06e44'])
    matte.push([box(0.38, 0.52, 0.01, x - 0.12, floor + 2.6, fz + 0.005), '#e6c84a'])
    matte.push([box(0.3, 0.2, 0.012, x - 0.12, floor + 2.7, fz + 0.002), '#f2efe6'])
    decorStrips.push(...contactPad(x, z, 1.3, 1.3, 0.4, 0.5))
  }

  // ---- Washer and dryer, a jug of detergent and a laundry basket -------------
  for (const [x, dryer] of [[-8.65, false], [-6.95, true]] as const) {
    const z = frontZ - 0.16 - 0.85
    enamel.push([rounded(1.6, 2.0, 1.5, 0.07, x, floor + 1.03, z, 3), '#d4d0c4'])
    enamel.push([rounded(1.6, 0.34, 0.24, 0.04, x, floor + 2.2, z + 0.62, 2), '#d8d5cc'])
    for (const dx of [-0.5, 0.45]) metal.push([cylinder(0.075, 0.075, 0.06, 0, 0, 0, 14).rotateX(Math.PI / 2).translate(x + dx, floor + 2.2, z + 0.48), '#c8ccd0'])
    // Front-load door: chrome ring and smoked glass.
    metal.push([new THREE.TorusGeometry(0.44, 0.045, 10, 36).translate(x, floor + 0.98, z - 0.77), '#cfd3d6'])
    enamel.push([cylinder(0.41, 0.41, 0.03, 0, 0, 0, 32).rotateX(Math.PI / 2).translate(x, floor + 0.98, z - 0.765), dryer ? '#2a2c30' : '#26313a'])
    if (!dryer) {
      matte.push([box(0.5, 0.16, 0.02, x - 0.45, floor + 1.82, z - 0.755), '#d0cdc4'])
      enamel.push([rounded(0.3, 0.46, 0.22, 0.05, x + 0.4, floor + 2.27, z - 0.2, 2), '#e0661c'])
      enamel.push([cylinder(0.05, 0.05, 0.06, x + 0.4, floor + 2.53, z - 0.2, 10), '#f2f2f2'])
    } else {
      // Laundry basket with a heap of clothes.
      const bx = x + 0.05
      const by = floor + 2.03
      const bz = z - 0.12
      for (const [w, h, d, dx, dy, dz] of [
        [1.1, 0.04, 0.8, 0, 0.02, 0], [1.1, 0.5, 0.04, 0, 0.25, -0.4], [1.1, 0.5, 0.04, 0, 0.25, 0.4],
        [0.04, 0.5, 0.8, -0.55, 0.25, 0], [0.04, 0.5, 0.8, 0.55, 0.25, 0],
      ] as const) matte.push([box(w, h, d, bx + dx, by + dy, bz + dz), '#d9d2c2'])
      matte.push([rounded(1.0, 0.5, 0.72, 0.2, bx, by + 0.38, bz, 3).scale(1, 1, 1), '#58698a'])
      matte.push([rounded(0.5, 0.25, 0.4, 0.1, bx - 0.2, by + 0.66, bz + 0.1, 2), '#a63a32'])
    }
  }
  decorStrips.push(...contactPad(-7.8, frontZ - 1.01, 3.3, 1.5, 0.35, 0.55))

  // ---- Couch on the paneled part: a tired corduroy three-seater ---------------
  {
    const cx = -2.35
    const cz = frontZ - 0.98
    const body = new THREE.Color('#5e4a38')
    for (const [dx, dz] of [[-2.15, -0.8], [2.15, -0.8], [-2.15, 0.8], [2.15, 0.8]] as const) {
      trimDecor.push([boxUv(cylinder(0.05, 0.04, 0.25, cx + dx, floor + 0.125, cz + dz, 8)), '#3a2414'])
    }
    fabric.push([rounded(4.6, 0.62, 1.9, 0.1, cx, floor + 0.56, cz, 3), body])
    // Rolled arms, a touch lower at the front.
    for (const side of [-1, 1]) {
      fabric.push([rounded(0.46, 1.28, 1.9, 0.2, 0, 0, 0, 4).rotateX(0.03).translate(cx + side * 2.08, floor + 0.9, cz), body])
      fabric.push([cylinder(0.25, 0.25, 1.86, 0, 0, 0, 16).rotateX(Math.PI / 2).translate(cx + side * 2.1, floor + 1.5, cz), body.clone().multiplyScalar(1.04)])
    }
    fabric.push([rounded(3.74, 1.34, 0.46, 0.16, cx, floor + 1.5, cz + 0.72, 3), body.clone().multiplyScalar(0.92)])
    for (let seat = 0; seat < 3; seat += 1) {
      const sx = cx - 1.24 + seat * 1.24
      const tone = new THREE.Color('#6d5743').multiplyScalar(0.92 + random() * 0.14)
      // The middle seat is the favourite: flattened and pushed forward.
      const sag = seat === 1 ? 0.85 : 1
      fabric.push([rounded(1.2, 0.36, 1.36, 0.14, 0, 0, 0, 4).scale(1, sag, 1).rotateZ((random() - 0.5) * 0.04).translate(sx, floor + 1.03 - (1 - sag) * 0.15, cz - 0.22 - (seat === 1 ? 0.05 : 0)), tone])
      fabric.push([rounded(1.18, 1.0, 0.38, 0.18, 0, 0, 0, 4).rotateX(-0.16 - random() * 0.06).rotateZ((random() - 0.5) * 0.05).translate(sx, floor + 1.72, cz + 0.4), tone])
      // Welt piping along the seat cushion's front edge.
      fabric.push([cylinder(0.022, 0.022, 1.12, 0, 0, 0, 6).rotateZ(Math.PI / 2).translate(sx, floor + 1.03 + 0.17 * sag, cz - 0.9), tone.clone().multiplyScalar(0.8)])
    }
    fabric.push([rounded(0.62, 0.56, 0.2, 0.12, 0, 0, 0, 3).rotateX(-0.35).rotateY(0.4).rotateZ(0.2).translate(cx + 1.55, floor + 1.52, cz + 0.1), '#8c3f2c'])
    // A crocheted afghan thrown over the left arm and onto the seat.
    fabric.push([rounded(0.56, 0.1, 1.2, 0.05, 0, 0, 0, 2).rotateZ(-0.12).translate(cx - 2.05, floor + 1.78, cz + 0.05), '#4d5f50'])
    fabric.push([rounded(0.1, 0.75, 1.2, 0.05, 0, 0, 0, 2).rotateZ(0.08).translate(cx - 2.34, floor + 1.4, cz + 0.05), '#4d5f50'])
    fabric.push([rounded(0.8, 0.07, 1.1, 0.04, 0, 0, 0, 2).rotateZ(0.05).translate(cx - 1.55, floor + 1.24, cz - 0.15), '#5d6a4e'])
    decorStrips.push(...contactPad(cx, cz, 4.6, 1.9, 0.35, 0.5, true))
  }
  // ---- Old TV on a low cabinet ----------------------------------------------
  {
    const x = 1.75
    const z = frontZ - 0.62
    trimDecor.push([boxUv(rounded(2.0, 1.1, 1.0, 0.03, x, floor + 0.55, z, 2)), '#6a4a30'])
    matte.push([box(1.9, 0.02, 0.9, x, floor + 0.62, z - 0.06), '#20160e'])
    matte.push([rounded(1.4, 1.15, 1.1, 0.08, x - 0.15, floor + 1.68, z, 3), '#2b2826'])
    const screen = new THREE.PlaneGeometry(0.95, 0.74, 6, 6)
    const position = screen.getAttribute('position')
    for (let index = 0; index < position.count; index += 1) {
      const u = position.getX(index) / 0.475
      const v = position.getY(index) / 0.37
      position.setZ(index, 0.035 * (1 - (u * u + v * v) / 2))
    }
    screen.rotateY(Math.PI).translate(x - 0.25, floor + 1.7, z - 0.551)
    lit.push([screen, hot('#607184', 0.22)])
    for (const dy of [0.2, 0]) metal.push([cylinder(0.04, 0.04, 0.05, 0, 0, 0, 10).rotateX(Math.PI / 2).translate(x + 0.4, floor + 1.7 + dy, z - 0.56), '#9a9ea2'])
    metal.push([new THREE.SphereGeometry(0.07, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(x - 0.15, floor + 2.25, z + 0.1), '#2a2a2a'])
    for (const tilt of [-0.55, 0.5]) metal.push([cylinder(0.006, 0.006, 0.95, 0, 0.47, 0, 5).rotateZ(tilt).translate(x - 0.15, floor + 2.28, z + 0.1), '#c0c4c8'])
    glows.push([facing(1.8, 1.4, x - 0.25, floor + 0.02, z - 1.3, 'up'), hot('#5878a8', 0.14)])
    decorStrips.push(...contactPad(x, z, 2.0, 1.0, 0.3, 0.45))
  }

  // ---- Staircase to a landing, a door ajar, storage underneath --------------
  const stairX0 = 3.6
  const run = 0.58
  const risers = 12
  const landingY = 3.0
  const rise = (landingY - floor) / risers
  const zOpen = 8.55
  const zWall = frontZ
  const width = zWall - zOpen
  const zMid = (zOpen + zWall) / 2
  const landingX = stairX0 + (risers - 1) * run - 0.04
  const slope = rise / run
  const angle = Math.atan(slope)
  for (let step = 0; step < risers - 1; step += 1) {
    const top = floor + (step + 1) * rise
    trim.push([boxUv(box(run + 0.05, 0.07, width - 0.02, stairX0 + step * run + run / 2 - 0.025, top - 0.035, zMid)), '#8a6440'])
  }
  for (let step = 0; step < risers; step += 1) {
    const top = floor + (step + 1) * rise
    trim.push([boxUv(box(0.03, rise - 0.07, width - 0.06, stairX0 + step * run + 0.015, top - 0.07 - (rise - 0.07) / 2, zMid)), '#b9ae9c'])
  }
  // Landing deck and the posts under it.
  trim.push([boxUv(box(BASEMENT_SIDE_X - landingX, 0.12, width, (landingX + BASEMENT_SIDE_X) / 2, landingY - 0.06, zMid)), '#8a6440'])
  trim.push([boxUv(box(BASEMENT_SIDE_X - landingX, 0.3, 0.06, (landingX + BASEMENT_SIDE_X) / 2, landingY - 0.27, zOpen + 0.03)), '#6e4c30'])
  for (const px of [landingX + 0.08, BASEMENT_SIDE_X - 0.08]) trim.push([boxUv(box(0.14, landingY - floor - 0.12, 0.14, px, (floor + landingY - 0.12) / 2, zOpen + 0.08)), '#6e4c30'])
  // Stringers, following the line of the nosings.
  const noseY = (x: number) => floor + rise + (x - stairX0) * slope
  for (const [z, thick] of [[zOpen + 0.03, 0.06], [zWall - 0.03, 0.04]] as const) {
    const xa = stairX0 - 0.4
    const xb = landingX + 0.02
    const length = (xb - xa) / Math.cos(angle)
    trim.push([boxUv(box(length, 0.42, thick, 0, 0, 0).rotateZ(angle).translate((xa + xb) / 2, (noseY(xa) + noseY(xb)) / 2 - 0.24, z)), '#6e4c30'])
  }
  // Handrail: newel post, a baluster on every tread, the rail, and a guard along the landing.
  const railH = 1.85
  trim.push([boxUv(box(0.15, railH + 0.35, 0.15, stairX0 - 0.1, floor + (railH + 0.35) / 2, zOpen + 0.03)), '#5e3e24'])
  trim.push([boxUv(box(0.2, 0.08, 0.2, stairX0 - 0.1, floor + railH + 0.39, zOpen + 0.03)), '#5e3e24'])
  for (let step = 0; step < risers - 1; step += 1) {
    const x = stairX0 + step * run + run * 0.5
    const top = floor + (step + 1) * rise
    const railY = noseY(x) + railH
    trim.push([boxUv(box(0.045, railY - top, 0.045, x, (top + railY) / 2, zOpen + 0.05)), '#c9bfae'])
  }
  {
    const xa = stairX0 - 0.1
    const xb = landingX
    const length = (xb - xa) / Math.cos(angle)
    trim.push([boxUv(box(length, 0.08, 0.11, 0, 0, 0).rotateZ(angle).translate((xa + xb) / 2, (noseY(xa) + noseY(xb)) / 2 + railH, zOpen + 0.05)), '#5e3e24'])
    trim.push([boxUv(box(BASEMENT_SIDE_X - landingX, 0.08, 0.11, (landingX + BASEMENT_SIDE_X) / 2, landingY + railH, zOpen + 0.05)), '#5e3e24'])
    trim.push([boxUv(box(0.14, railH + 0.05, 0.14, landingX, landingY + (railH + 0.05) / 2, zOpen + 0.05)), '#5e3e24'])
    for (let x = landingX + 0.4; x < BASEMENT_SIDE_X - 0.1; x += 0.4) {
      trim.push([boxUv(box(0.045, railH, 0.045, x, landingY + railH / 2, zOpen + 0.05)), '#c9bfae'])
    }
  }
  // Under the stairs the floor and wall sit in shade.
  strips.push({ origin: new THREE.Vector3(stairX0, floor + 0.013, zOpen), along: new THREE.Vector3(BASEMENT_SIDE_X - stairX0, 0, 0), across: new THREE.Vector3(0, 0, width - 0.01), alpha: 0.32, flat: true })
  strips.push({ origin: new THREE.Vector3(stairX0, floor + 0.013, zOpen), along: new THREE.Vector3(BASEMENT_SIDE_X - stairX0, 0, 0), across: new THREE.Vector3(0, 0, -0.7), alpha: 0.32 })

  // The door at the top, ajar, warm house light leaking round it and under it.
  {
    const doorZ0 = 9.0
    const doorZ1 = 10.7
    const doorH = 3.96
    const wallX = BASEMENT_SIDE_X
    const doorY = landingY + doorH / 2 + 0.03
    lit.push([facing(doorZ1 - doorZ0, doorH + 0.04, wallX - 0.006, landingY + (doorH + 0.04) / 2, (doorZ0 + doorZ1) / 2, '-x'), hot('#ffd6a0', 1.9)])
    for (const z of [doorZ0 - 0.06, doorZ1 + 0.06]) trim.push([boxUv(box(0.07, doorH + 0.14, 0.12, wallX - 0.035, landingY + (doorH + 0.14) / 2, z)), '#c9bfae'])
    trim.push([boxUv(box(0.07, 0.14, doorZ1 - doorZ0 + 0.24, wallX - 0.035, landingY + doorH + 0.1, (doorZ0 + doorZ1) / 2)), '#c9bfae'])
    const hinge = new THREE.Matrix4().makeTranslation(wallX - 0.05, doorY, doorZ1 - 0.02)
      .multiply(new THREE.Matrix4().makeRotationY(0.17))
    const slabW = doorZ1 - doorZ0 - 0.04
    enamel.push([rounded(0.09, doorH - 0.04, slabW, 0.02, -0.045, 0, -slabW / 2, 2).applyMatrix4(hinge), '#c7bead'])
    for (const dy of [0.95, -0.9]) enamel.push([box(0.02, 1.5, slabW - 0.5, -0.1, dy, -slabW / 2).applyMatrix4(hinge), '#bdb3a1'])
    metal.push([new THREE.SphereGeometry(0.06, 12, 8).translate(-0.16, -0.12, -slabW + 0.16).applyMatrix4(hinge), '#b8913e'])
    glows.push([facing(2.3, 1.8, wallX - 1.1, landingY + 0.006, (doorZ0 + doorZ1) / 2 - 0.25, 'up'), hot('#ffc887', 0.42)])
    glows.push([facing(2.4, 4.6, wallX - 0.02, doorY, (doorZ0 + doorZ1) / 2 - 0.5, '-x'), hot('#ffc887', 0.2)])
    glows.push([facing(2.6, 1.8, wallX - 2.2, landingY - 2 * rise + 0.02, zMid, 'up'), hot('#ffc887', 0.12)])
  }

  // Metal storage rack under the landing, loaded with boxes, bins and paint cans.
  {
    const x0 = landingX + 0.3
    const x1 = BASEMENT_SIDE_X - 0.12
    const z0 = zWall - 1.05
    const z1 = zWall - 0.06
    for (const x of [x0, x1]) for (const z of [z0, z1]) metal.push([box(0.05, landingY - floor - 0.2, 0.05, x, (floor + landingY - 0.2) / 2, z), '#5c6064'])
    const shelves = [floor + 0.25, floor + 1.45, floor + 2.65, floor + 3.85]
    for (const y of shelves) metal.push([box(x1 - x0 + 0.05, 0.035, z1 - z0 + 0.05, (x0 + x1) / 2, y, (z0 + z1) / 2), '#6a6e72'])
    const cardboard = ['#a8865a', '#b8956a', '#9a7a50', '#c2a47a']
    for (const y of shelves) {
      let x = x0 + 0.08
      while (x < x1 - 0.35) {
        const roll = random()
        const w = 0.45 + random() * 0.45
        if (x + w > x1 - 0.05) break
        if (roll < 0.55) {
          const h = 0.45 + random() * 0.55
          const d = 0.6 + random() * 0.3
          matte.push([box(w, h, d, x + w / 2, y + 0.02 + h / 2, z1 - d / 2 - 0.02), cardboard[Math.floor(random() * cardboard.length)]!])
          matte.push([box(w + 0.004, 0.006, 0.12, x + w / 2, y + 0.02 + h + 0.003, z1 - d / 2 - 0.02), '#c9b27a'])
        } else if (roll < 0.85) {
          const h = 0.5 + random() * 0.3
          enamel.push([rounded(w, h, 0.8, 0.04, x + w / 2, y + 0.02 + h / 2, (z0 + z1) / 2, 2), '#d6d8d2'])
          enamel.push([rounded(w + 0.04, 0.07, 0.84, 0.03, x + w / 2, y + 0.02 + h + 0.03, (z0 + z1) / 2, 2), random() > 0.5 ? '#2b5e9e' : '#b23a2e'])
        } else {
          metal.push([cylinder(0.17, 0.17, 0.42, x + 0.2, y + 0.23, z1 - 0.3, 16), '#9a9ea2'])
          matte.push([cylinder(0.172, 0.172, 0.22, x + 0.2, y + 0.22, z1 - 0.3, 16), random() > 0.5 ? '#c9c3b5' : '#6f8aa0'])
        }
        x += w + 0.06
      }
    }
    decorStrips.push(...contactPad((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, 0.25, 0.45, true))
  }
  // Boxes stacked under the stairs.
  for (const [x, w, h, d] of [[6.4, 0.9, 0.7, 0.9], [7.4, 1.0, 1.0, 1.0], [7.35, 0.8, 0.55, 0.8], [8.5, 1.1, 1.3, 1.0]] as const) {
    const base = x === 7.35 ? floor + 1.0 : floor
    matte.push([box(w, h, d, x, base + h / 2, zWall - d / 2 - 0.08), x === 7.35 ? '#8c2f2a' : '#a8865a'])
    matte.push([box(w + 0.004, 0.006, 0.14, x, base + h + 0.003, zWall - d / 2 - 0.08), '#c9b27a'])
  }

  // ---- Coat on a hook rail by the stairs (right wall) ------------------------
  {
    const wallX = BASEMENT_SIDE_X
    const z = 6.6
    const y = 3.3
    trimDecor.push([boxUv(box(0.05, 0.16, 1.5, wallX - 0.025, y, z)), '#6a4528'])
    for (const dz of [-0.5, 0, 0.5]) metal.push([cylinder(0.018, 0.018, 0.16, 0, 0, 0, 6).rotateZ(Math.PI / 2 - 0.4).translate(wallX - 0.11, y + 0.02, z + dz), '#2a2a2a'])
    // Brown canvas work jacket hanging off the middle hook: shoulders, collar, sleeves,
    // pockets and cuffs, swinging a little off the wall at the hem.
    const coat = new THREE.Color('#6a5236')
    const hookX = wallX - 0.16
    fabric.push([rounded(0.24, 0.5, 0.9, 0.1, 0, 0, 0, 3).rotateX(0.05).translate(hookX - 0.04, y - 0.38, z), coat])
    fabric.push([rounded(0.26, 1.35, 0.86, 0.1, 0, 0, 0, 3).rotateZ(0.06).translate(hookX - 0.08, y - 1.25, z), coat])
    fabric.push([rounded(0.16, 0.24, 0.5, 0.07, 0, 0, 0, 2).rotateX(Math.PI / 2).translate(hookX - 0.08, y - 0.12, z), '#4e3c28'])
    for (const side of [-1, 1]) {
      fabric.push([rounded(0.22, 1.25, 0.25, 0.1, 0, 0, 0, 3).rotateX(side * 0.1).translate(hookX - 0.1, y - 1.0, z + side * 0.47), coat.clone().multiplyScalar(0.94)])
      fabric.push([rounded(0.24, 0.12, 0.26, 0.04, 0, 0, 0, 2).translate(hookX - 0.1, y - 1.62, z + side * 0.52), '#4e3c28'])
      fabric.push([rounded(0.03, 0.26, 0.24, 0.01, 0, 0, 0, 1).translate(hookX - 0.215, y - 1.45, z + side * 0.2), coat.clone().multiplyScalar(0.85)])
    }
    for (let k = 0; k < 5; k += 1) metal.push([cylinder(0.014, 0.014, 0.01, 0, 0, 0, 8).rotateZ(Math.PI / 2).translate(hookX - 0.215, y - 0.6 - k * 0.24, z + 0.02), '#b8913e'])    // A red cap on the last hook.
    matte.push([new THREE.SphereGeometry(0.2, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.8, 1).translate(wallX - 0.22, y - 0.02, z + 0.5), '#a3302a'])
    matte.push([cylinder(0.2, 0.2, 0.015, 0, 0, 0, 14).scale(1.3, 1, 1).translate(wallX - 0.36, y - 0.03, z + 0.5), '#8c2822'])
  }

  // ---- Side table: pizza, chip case, decks, bottle caps ---------------------
  {
    const x = -11.4
    const z = 3.6
    const top = floor + 1.55
    trimDecor.push([boxUv(rounded(1.2, 0.06, 1.7, 0.02, x, top - 0.03, z, 2)), '#5a3d26'])
    for (const [dx, dz] of [[-0.48, -0.72], [0.48, -0.72], [-0.48, 0.72], [0.48, 0.72]] as const) {
      metal.push([cylinder(0.025, 0.025, 1.52, x + dx, floor + 0.76, z + dz, 6), '#2a2a2c'])
    }
    // Open pizza box, lid propped against the wall, two slices left.
    const pz = z - 0.35
    matte.push([box(0.8, 0.07, 0.8, x + 0.05, top + 0.035, pz), '#c8a676'])
    matte.push([box(0.02, 0.8, 0.8, x - 0.36, top + 0.42, pz).rotateZ(0), '#d2b285'])
    matte.push([new THREE.CylinderGeometry(0.34, 0.34, 0.03, 20, 1, false, 0.4, Math.PI * 0.55).translate(x + 0.05, top + 0.085, pz), '#d9a441'])
    for (const [dx, dz] of [[0.18, -0.12], [0.1, 0.05], [0.24, 0.02]] as const) matte.push([cylinder(0.04, 0.04, 0.012, x + dx, top + 0.104, pz + dz, 10), '#8f2a1a'])
    // Aluminium chip case and two card decks.
    metal.push([rounded(0.42, 0.2, 0.7, 0.03, x + 0.2, top + 0.1, z + 0.45, 2), '#b9bcc0'])
    matte.push([box(0.43, 0.02, 0.71, x + 0.2, top + 0.1, z + 0.45), '#2a2a2c'])
    metal.push([new THREE.TorusGeometry(0.08, 0.012, 6, 12, Math.PI).rotateY(Math.PI / 2).translate(x + 0.42, top + 0.12, z + 0.45), '#d0d2d4'])
    matte.push([box(0.07, 0.17, 0.12, x - 0.2, top + 0.085, z + 0.25).rotateY(0), '#b8322a'])
    matte.push([box(0.12, 0.07, 0.17, x - 0.12, top + 0.035, z + 0.05), '#2f5fa8'])
    // Empty bottle and loose caps.
    enamel.push([new THREE.LatheGeometry([[0, 0], [0.05, 0], [0.052, 0.18], [0.02, 0.26], [0.016, 0.32], [0.018, 0.33], [0, 0.33]].map(([r, h]) => new THREE.Vector2(r!, h!)), 14).translate(x - 0.3, top, z + 0.6), '#4a2a0e'])
    const capColors = ['#c0392b', '#c8a040', '#bfc5c9', '#2f5fa8']
    for (const [cx, cy, cz] of [[x - 0.05, top, z + 0.7], [x + 0.32, top, z - 0.02], [x - 0.42, top, z - 0.05], [x + 0.9, floor, z + 0.4], [x + 1.4, floor, z - 0.6], [x + 0.6, floor, z - 1.1]] as const) {
      metal.push([cylinder(0.024, 0.026, 0.008, cx, cy + 0.004, cz, 10), capColors[Math.floor(random() * capColors.length)]!])
    }
    decorStrips.push(...contactPad(x, z, 1.1, 1.6, 0.3, 0.32, true))
  }

  // ---- Front wall shading ---------------------------------------------------
  const sx = BASEMENT_SIDE_X - 0.006
  const fz = frontZ - 0.006
  strips.push(
    // Above the baseboard on the paneled part, foot of the block wall.
    { origin: new THREE.Vector3(blockRight, floor + 0.285, fz), along: new THREE.Vector3(sx - blockRight, 0, 0), across: new THREE.Vector3(0, 0.75, 0), alpha: 0.26 },
    { origin: new THREE.Vector3(-sx, floor, blockFace - 0.006), along: new THREE.Vector3(blockRight + sx, 0, 0), across: new THREE.Vector3(0, 0.8, 0), alpha: 0.34 },
    // Under the ceiling.
    { origin: new THREE.Vector3(blockRight, ceilingY - 0.1, fz), along: new THREE.Vector3(sx - blockRight, 0, 0), across: new THREE.Vector3(0, -0.9, 0), alpha: 0.3 },
    { origin: new THREE.Vector3(-sx, ceilingY, blockFace - 0.006), along: new THREE.Vector3(blockRight + sx, 0, 0), across: new THREE.Vector3(0, -0.9, 0), alpha: 0.34 },
    { origin: new THREE.Vector3(-sx, ceilingY - 0.004, frontZ), along: new THREE.Vector3(sx * 2, 0, 0), across: new THREE.Vector3(0, 0, -1), alpha: 0.28 },
    // Front corners, both faces.
    { origin: new THREE.Vector3(-sx, floor, blockFace - 0.006), along: new THREE.Vector3(0, ceilingY - floor, 0), across: new THREE.Vector3(0.85, 0, 0), alpha: 0.32 },
    { origin: new THREE.Vector3(-sx, floor, blockFace), along: new THREE.Vector3(0, ceilingY - floor, 0), across: new THREE.Vector3(0, 0, -0.85), alpha: 0.32 },
    { origin: new THREE.Vector3(sx, floor, fz), along: new THREE.Vector3(0, ceilingY - floor, 0), across: new THREE.Vector3(-0.85, 0, 0), alpha: 0.3 },
    { origin: new THREE.Vector3(sx, floor, frontZ), along: new THREE.Vector3(0, ceilingY - floor, 0), across: new THREE.Vector3(0, 0, -0.85), alpha: 0.3 },
    // Floor along the front wall.
    { origin: new THREE.Vector3(-sx, floor + 0.013, blockFace), along: new THREE.Vector3(sx * 2, 0, 0), across: new THREE.Vector3(0, 0, -1.3), alpha: 0.5 },
  )
}

// ---- Neon sign with real glass tubes -----------------------------------------

/** Single-stroke neon letters on a unit cap height; strokes are polylines, `loop` closes one. */
const NEON_GLYPHS: Readonly<Record<string, { w: number; strokes: ReadonlyArray<ReadonlyArray<readonly [number, number]>>; loop?: boolean }>> = {
  H: { w: 0.62, strokes: [[[0, 0], [0, 1]], [[0.62, 0], [0.62, 1]], [[0, 0.52], [0.62, 0.52]]] },
  M: { w: 0.8, strokes: [[[0, 0], [0, 1], [0.4, 0.4], [0.8, 1], [0.8, 0]]] },
  E: { w: 0.54, strokes: [[[0.54, 1], [0, 1], [0, 0], [0.54, 0]], [[0, 0.52], [0.44, 0.52]]] },
  A: { w: 0.7, strokes: [[[0, 0], [0.35, 1], [0.7, 0]], [[0.13, 0.38], [0.57, 0.38]]] },
  O: { w: 0.72, strokes: [Array.from({ length: 33 }, (_, i) => {
    const a = (i / 32) * Math.PI * 2
    return [0.36 + Math.cos(a) * 0.36, 0.5 + Math.sin(a) * 0.5] as const
  })] },
  G: { w: 0.72, strokes: [[
    ...Array.from({ length: 27 }, (_, i) => {
      const a = (40 + (i / 26) * 285) * (Math.PI / 180)
      return [0.36 + Math.cos(a) * 0.36, 0.5 + Math.sin(a) * 0.5] as const
    }),
    [0.72, 0.46], [0.42, 0.46],
  ]] },
  ' ': { w: 0.36, strokes: [] },
}

/** Resamples a polyline into points every `step` so a Catmull-Rom through them keeps straight runs straight and only rounds the corners. */
function densePolyline(points: ReadonlyArray<THREE.Vector3>, step: number) {
  const out: THREE.Vector3[] = []
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!
    const b = points[index + 1]!
    const count = Math.max(1, Math.ceil(a.distanceTo(b) / step))
    for (let k = 0; k < count; k += 1) out.push(a.clone().lerp(b, k / count))
  }
  out.push(points[points.length - 1]!.clone())
  return out
}

/**
 * The HOME GAME sign as real neon: bent glass tubes along each letter stroke
 * with a white-hot emissive core (the material the room's buzz/flicker loop
 * drives) inside a coloured glass sleeve, blacked-out electrode ends turning
 * into the backing, clear standoff clips, a black painted backing panel bolted
 * to the paneling, a transformer, its cord down the wall to an outlet, and a
 * soft spill of the tube colour on the wall around it.
 */
function buildNeonTubes(kit: BasementKit, spec: NeonSpec, center: THREE.Vector3) {
  const { build, metal, matte, enamel, glows, decorStrips } = kit
  const capHeight = 0.6
  const gap = 0.17
  const letters = [...spec.text.toUpperCase()].map(letter => NEON_GLYPHS[letter] ?? NEON_GLYPHS[' ']!)
  const total = letters.reduce((sum, glyph) => sum + glyph.w, 0) + gap * (letters.length - 1)
  const tubeZ = center.z + 0.12
  const cores: THREE.BufferGeometry[] = []
  const sleeves: THREE.BufferGeometry[] = []
  let cursor = -total / 2
  for (const glyph of letters) {
    for (const stroke of glyph.strokes) {
      const points = stroke.map(([u, v]) => new THREE.Vector3(
        center.x + (cursor + u) * capHeight,
        center.y + (v - 0.5) * capHeight,
        tubeZ
      ))
      const closed = points[0]!.distanceTo(points[points.length - 1]!) < 1e-3
      const curve = new THREE.CatmullRomCurve3(densePolyline(points, 0.04), false, 'centripetal')
      const length = curve.getLength()
      const segments = Math.max(8, Math.ceil(length / 0.025))
      cores.push(new THREE.TubeGeometry(curve, segments, 0.018, 6, false))
      sleeves.push(new THREE.TubeGeometry(curve, segments, 0.04, 8, false))
      // Electrodes: blacked-out tube ends bending back into the panel.
      if (!closed) {
        for (const end of [points[0]!, points[points.length - 1]!]) {
          metal.push([cylinder(0.032, 0.032, 0.12, 0, 0, 0, 8).rotateX(Math.PI / 2).translate(end.x, end.y, tubeZ - 0.06), '#141414'])
        }
      }
      // Clear standoff clips holding the tube off the panel.
      const mid = curve.getPointAt(0.5)
      metal.push([cylinder(0.008, 0.008, 0.11, 0, 0, 0, 5).rotateX(Math.PI / 2).translate(mid.x, mid.y - 0.035, tubeZ - 0.06), '#9aa0a4'])
      metal.push([new THREE.TorusGeometry(0.044, 0.006, 4, 10).translate(mid.x, mid.y, tubeZ), '#b8bdc0'])
    }
    cursor += glyph.w + gap
  }
  const prepared = (parts: THREE.BufferGeometry[]) => {
    const list = parts.map(geometry => {
      const next = geometry.index ? geometry.toNonIndexed() : geometry
      if (next !== geometry) geometry.dispose()
      for (const name of Object.keys(next.attributes)) if (name !== 'position' && name !== 'normal') next.deleteAttribute(name)
      return next
    })
    const merged = mergeGeometries(list, false)
    list.forEach(geometry => geometry.dispose())
    return merged
  }
  // Core: the flicker loop scales emissiveIntensity from userData.baseEmissive.
  const coreMaterial = new THREE.MeshStandardMaterial({
    color: '#000000',
    // Saturated tube colour: a white-hot core read as a fluorescent strip, not neon.
    emissive: hot(spec.glow, 2.2).lerp(hot(spec.core, 2.2), 0.35),
    emissiveIntensity: spec.intensity,
    roughness: 0.4,
    toneMapped: false,
  })
  coreMaterial.userData.baseEmissive = spec.intensity
  build.neonMaterials.push(coreMaterial)
  const core = plain(prepared(cores), coreMaterial, build.decor, 'theme-neon-sign')
  if (core) core.renderOrder = 3
  const sleeveMaterial = new THREE.MeshBasicMaterial({
    color: hot(spec.glow, 0.55),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  })
  const sleeve = plain(prepared(sleeves), sleeveMaterial, build.decor, 'theme-neon-glass')
  if (sleeve) sleeve.renderOrder = 4

  // Black backing panel on four bolts, transformer, cord to an outlet near the floor.
  const panelW = total * capHeight + 0.5
  const panelH = capHeight + 0.5
  enamel.push([rounded(panelW, panelH, 0.03, 0.02, center.x, center.y, center.z + 0.04, 2), '#0c0c0d'])
  decorStrips.push(...wallHangShadow(center.x, center.y, panelW, panelH, 0.06, center.z))
  for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
    metal.push([cylinder(0.025, 0.025, 0.05, 0, 0, 0, 8).rotateX(Math.PI / 2).translate(center.x + dx * (panelW / 2 - 0.12), center.y + dy * (panelH / 2 - 0.1), center.z + 0.06), '#7c8084'])
  }
  const tx = center.x + panelW / 2 - 0.5
  const ty = center.y - panelH / 2 - 0.2
  matte.push([rounded(0.36, 0.24, 0.14, 0.02, tx, ty, center.z + 0.07, 2), '#3a3a3c'])
  const outlet = new THREE.Vector3(tx + 0.9, BASEMENT_FLOOR_Y + 0.75, center.z)
  enamel.push([rounded(0.15, 0.24, 0.018, 0.006, outlet.x, outlet.y, outlet.z + 0.009, 2), '#e8e0cc'])
  matte.push([box(0.09, 0.11, 0.06, outlet.x, outlet.y + 0.04, outlet.z + 0.045), '#1a1a1a'])
  const cord = new THREE.CatmullRomCurve3([
    new THREE.Vector3(tx, ty - 0.12, center.z + 0.06),
    new THREE.Vector3(tx + 0.05, ty - 0.6, center.z + 0.02),
    new THREE.Vector3(tx + 0.4, (ty + outlet.y) / 2, center.z + 0.015),
    new THREE.Vector3(outlet.x - 0.05, outlet.y + 0.45, center.z + 0.02),
    new THREE.Vector3(outlet.x, outlet.y + 0.08, center.z + 0.06),
  ])
  matte.push([new THREE.TubeGeometry(cord, 40, 0.012, 5, false), '#121212'])
  // Coloured light spilling onto the paneling around the sign.
  glows.push([facing(panelW + 3.2, panelH + 2.6, center.x, center.y, center.z + 0.012, '+z'), hot(spec.glow, 0.5)])
}

/**
 * A finished basement: sealed slab floor under a braided rag rug, 70s wood
 * paneling (patched onto the lounge walls by themeApply), stained baseboards
 * and cove moulding, a lay-in acoustic ceiling with a duct and pipes, an old
 * enamel fridge, a shelf of cans with a boombox, a cooler, framed and glazed
 * posters, a dartboard with darts, and a bare Edison bulb on a cloth cord.
 */
function buildBasement(build: ThemeBuild, neon: NeonSpec | null) {
  const matte: ColoredPart[] = []
  const cans: ColoredPart[] = []
  const enamel: ColoredPart[] = []
  const metal: ColoredPart[] = []
  const trim: ColoredPart[] = []
  /** Wood that belongs to props (frames, shelf boards): hidden with the decor in the chill room. */
  const trimDecor: ColoredPart[] = []
  const blocks: ColoredPart[] = []
  const lit: ColoredPart[] = []
  const glows: ColoredPart[] = []
  const strips: OcclusionStrip[] = []
  const decorStrips: OcclusionStrip[] = []
  const fabric: ColoredPart[] = []
  const kit: BasementKit = { build, matte, cans, enamel, metal, trim, trimDecor, blocks, fabric, lit, glows, strips, decorStrips }
  const wall = BASEMENT_WALL_Z
  const floor = BASEMENT_FLOOR_Y
  const ceilingY = BASEMENT_CEILING_Y

  const can = (x: number, baseY: number, z: number, color: string, lying = false, yaw = 0) => {
    const body = splitColor(new THREE.LatheGeometry(CAN_PROFILE, 18), 0.205, color, '#c4c8cc')
    if (lying) body.translate(0, -0.12, 0).rotateZ(Math.PI / 2).translate(0, 0.065, 0)
    body.rotateY(yaw).translate(x, baseY, z)
    cans.push([body, null])
  }

  // ---- Shell: baseboards, cove moulding, corner trim ----------------------
  const baseboard = (shape: THREE.Shape) => {
    shape.moveTo(0, 0)
    shape.lineTo(0.05, 0)
    shape.lineTo(0.05, 0.205)
    shape.quadraticCurveTo(0.05, 0.24, 0.032, 0.252)
    shape.lineTo(0.017, 0.272)
    shape.quadraticCurveTo(0.009, 0.285, 0, 0.285)
    shape.closePath()
  }
  const cove = (shape: THREE.Shape) => {
    shape.moveTo(0, 0)
    shape.lineTo(0.1, 0)
    shape.lineTo(0.1, -0.012)
    shape.quadraticCurveTo(0.016, -0.016, 0.012, -0.1)
    shape.lineTo(0, -0.1)
    shape.closePath()
  }
  for (const piece of mouldingRun(baseboard, floor)) trim.push([boxUv(piece), '#7a5232'])
  for (const piece of mouldingRun(cove, ceilingY)) trim.push([boxUv(piece), '#7a5232'])
  for (const side of [-1, 1]) {
    trim.push([boxUv(box(0.045, ceilingY - floor, 0.045, side * (BASEMENT_SIDE_X - 0.022), (floor + ceilingY) / 2, wall + 0.022)), '#6c4628'])
  }

  // Wall outlet and switch plate on the back wall.
  enamel.push([rounded(0.15, 0.24, 0.018, 0.006, -2.4, -1.35, wall + 0.009, 2), '#e8e0cc'])
  matte.push([box(0.016, 0.05, 0.006, -2.43, -1.3, wall + 0.018), '#2a2622'])
  matte.push([box(0.016, 0.05, 0.006, -2.37, -1.3, wall + 0.018), '#2a2622'])
  matte.push([box(0.016, 0.05, 0.006, -2.43, -1.41, wall + 0.018), '#2a2622'])
  matte.push([box(0.016, 0.05, 0.006, -2.37, -1.41, wall + 0.018), '#2a2622'])
  enamel.push([rounded(0.15, 0.24, 0.018, 0.006, 0, 0, 0, 2).rotateY(Math.PI / 2).translate(-BASEMENT_SIDE_X + 0.009, 1.1, -5.6), '#e8e0cc'])

  // ---- Fridge: rounded enamel cabinet, two doors on gaskets, chrome hardware
  const fridge = { x: -9.3, z: -8.35 }
  const front = fridge.z + 0.61
  enamel.push([rounded(1.7, 4.1, 1.36, 0.1, fridge.x, floor + 0.1 + 2.05, fridge.z - 0.07, 4), '#e2dac8'])
  const doors = [
    { y0: floor + 2.92, y1: floor + 4.13 },
    { y0: floor + 0.17, y1: floor + 2.86 },
  ]
  for (const door of doors) {
    const h = door.y1 - door.y0
    const cy = (door.y0 + door.y1) / 2
    matte.push([box(1.6, h - 0.05, 0.03, fridge.x, cy, front + 0.012), '#191715'])
    enamel.push([rounded(1.66, h, 0.12, 0.05, fridge.x, cy, front + 0.085, 3), '#e6dfcd'])
    // Hinges on the left edge.
    metal.push([rounded(0.06, 0.1, 0.13, 0.015, fridge.x - 0.84, door.y1 - 0.08, front + 0.08, 2), '#b9bec2'])
    metal.push([rounded(0.06, 0.1, 0.13, 0.015, fridge.x - 0.84, door.y0 + 0.08, front + 0.08, 2), '#b9bec2'])
  }
  const handle = (y0: number, y1: number) => {
    const x = fridge.x + 0.68
    const z = front + 0.215
    metal.push([cylinder(0.028, 0.028, y1 - y0, x, (y0 + y1) / 2, z, 14), '#d4d8dc'])
    for (const y of [y0 + 0.04, y1 - 0.04]) {
      metal.push([cylinder(0.02, 0.024, 0.08, 0, 0, 0, 10).rotateX(Math.PI / 2).translate(x, y, z - 0.05), '#c8ccd0'])
    }
    metal.push([new THREE.SphereGeometry(0.028, 12, 8).translate(x, y1, z), '#d4d8dc'])
    metal.push([new THREE.SphereGeometry(0.028, 12, 8).translate(x, y0, z), '#d4d8dc'])
  }
  handle(floor + 3.0, floor + 3.6)
  handle(floor + 1.75, floor + 2.7)
  metal.push([rounded(0.34, 0.07, 0.015, 0.012, fridge.x - 0.15, floor + 3.05, front + 0.152, 2), '#cfd3d6'])
  // Kick plate grille.
  matte.push([box(1.5, 0.1, 0.04, fridge.x, floor + 0.05, front - 0.06), '#1c1b1a'])
  for (let slat = 0; slat < 7; slat += 1) {
    metal.push([box(0.012, 0.07, 0.02, fridge.x - 0.66 + slat * 0.22, floor + 0.05, front - 0.035), '#3a3c3e'])
  }
  // Magnets, a takeout menu, a photo and the old note on the fridge door.
  const magnet = (x: number, y: number, color: string) => matte.push([cylinder(0.035, 0.035, 0.022, 0, 0, 0, 12).rotateX(Math.PI / 2).translate(x, y, front + 0.156), color])
  matte.push([box(0.5, 0.36, 0.004, fridge.x - 0.3, floor + 2.5, front + 0.147).rotateZ(0), '#e8d9a0'])
  matte.push([box(0.42, 0.62, 0.004, fridge.x + 0.18, floor + 1.75, front + 0.147), '#d6cfc0'])
  matte.push([box(0.36, 0.14, 0.005, fridge.x + 0.18, floor + 1.95, front + 0.149), '#a8322a'])
  matte.push([box(0.3, 0.38, 0.004, fridge.x - 0.42, floor + 1.55, front + 0.147), '#f2efe6'])
  matte.push([box(0.25, 0.27, 0.005, fridge.x - 0.42, floor + 1.58, front + 0.149), '#5a6a7a'])
  magnet(fridge.x - 0.3, floor + 2.66, '#c0392b')
  magnet(fridge.x + 0.18, floor + 2.05, '#2f5fa8')
  magnet(fridge.x - 0.42, floor + 1.73, '#d4a72c')
  magnet(fridge.x - 0.05, floor + 3.7, '#2f8f4e')
  can(fridge.x + 0.1, floor + 4.2, fridge.z, '#b8322a')
  can(fridge.x - 0.4, floor + 4.2, fridge.z + 0.1, '#2f5fa8')
  can(fridge.x - 0.15, floor + 4.2, fridge.z - 0.3, '#bfc5c9', false, 0.4)

  // ---- Shelf with brackets, cans and a boombox -----------------------------
  for (const y of [1.0, 2.2]) {
    trimDecor.push([boxUv(rounded(2.9, 0.07, 0.5, 0.018, 8, y, wall + 0.26, 2)), '#9a6e44'])
    for (const bx of [6.9, 9.1]) {
      metal.push([box(0.035, 0.36, 0.02, bx, y - 0.2, wall + 0.012), '#2a2a2c'])
      metal.push([box(0.035, 0.02, 0.42, bx, y - 0.045, wall + 0.22), '#2a2a2c'])
      metal.push([box(0.03, 0.4, 0.02, 0, 0, 0).rotateX(Math.PI / 4).translate(bx, y - 0.19, wall + 0.15), '#2a2a2c'])
    }
  }
  const palette = ['#b8322a', '#bfc5c9', '#2f5fa8', '#d4a72c', '#2f8f4e']
  for (let index = 0; index < 9; index += 1) can(6.9 + index * 0.16, 1.035, wall + 0.3 + (index % 2) * 0.05, palette[index % palette.length]!, false, index)
  for (let index = 0; index < 5; index += 1) can(6.95 + index * 0.17, 2.235, wall + 0.32, palette[(index + 2) % palette.length]!, false, index * 2)
  // Bottles among the cans: tinted glass in the cans' glossy bucket (the clear coat and the
  // tinted metal reflection read as thick coloured glass), paper labels in the matte one.
  const bottle = (x: number, baseY: number, z: number, profile: ReadonlyArray<readonly [number, number]>, glassColor: string, label: { color: string; y0: number; y1: number } | null, cap: string | null) => {
    cans.push([new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y + 0.0005)), 18).translate(x, baseY, z), glassColor])
    if (label) {
      const radius = profile.reduce((widest, [r]) => Math.max(widest, r), 0) + 0.0025
      matte.push([new THREE.CylinderGeometry(radius, radius, label.y1 - label.y0, 18, 1, true, 0.6, Math.PI * 1.5).translate(x, baseY + (label.y0 + label.y1) / 2, z), label.color])
    }
    const top = profile[profile.length - 1]![1]
    if (cap) metal.push([cylinder(0.029, 0.029, 0.018, x, baseY + top - 0.006, z, 12), cap])
  }
  const LONGNECK = [[0, 0.004], [0.05, 0], [0.06, 0.008], [0.061, 0.27], [0.055, 0.31], [0.03, 0.37], [0.024, 0.42], [0.027, 0.43], [0.026, 0.45], [0, 0.45]] as const
  const WHISKEY = [[0, 0.004], [0.068, 0], [0.076, 0.012], [0.077, 0.37], [0.068, 0.405], [0.034, 0.44], [0.028, 0.5], [0.033, 0.505], [0.033, 0.55], [0, 0.55]] as const
  bottle(7.86, 2.235, wall + 0.3, WHISKEY, '#6a3408', { color: '#e9dfc4', y0: 0.12, y1: 0.29 }, '#1c1c1c')
  bottle(8.08, 2.235, wall + 0.36, LONGNECK, '#3b1d06', { color: '#c43a2c', y0: 0.1, y1: 0.22 }, '#c8a040')
  bottle(8.24, 2.235, wall + 0.28, LONGNECK, '#1d4a22', { color: '#ece6d6', y0: 0.1, y1: 0.21 }, '#bfc5c9')
  bottle(8.62, 1.035, wall + 0.32, LONGNECK, '#3b1d06', { color: '#2f5fa8', y0: 0.1, y1: 0.22 }, '#c8a040')
  bottle(8.82, 1.035, wall + 0.28, LONGNECK, '#3b1d06', null, null)
  // Boombox.
  const boom = { x: 8.85, y: 2.235 + 0.21, z: wall + 0.27 }
  matte.push([rounded(0.95, 0.42, 0.28, 0.035, boom.x, boom.y, boom.z, 3), '#2b2b30'])
  for (const side of [-1, 1]) {
    metal.push([cylinder(0.13, 0.13, 0.02, 0, 0, 0, 24).rotateX(Math.PI / 2).translate(boom.x + side * 0.29, boom.y - 0.02, boom.z + 0.14), '#55585e'])
    matte.push([cylinder(0.1, 0.06, 0.03, 0, 0, 0, 24).rotateX(-Math.PI / 2).translate(boom.x + side * 0.29, boom.y - 0.02, boom.z + 0.15), '#121214'])
  }
  matte.push([box(0.2, 0.11, 0.01, boom.x, boom.y - 0.03, boom.z + 0.142), '#0e0e10'])
  metal.push([box(0.3, 0.03, 0.01, boom.x, boom.y + 0.14, boom.z + 0.142), '#8a8e94'])
  metal.push([new THREE.TorusGeometry(0.3, 0.013, 6, 24, Math.PI).translate(boom.x, boom.y + 0.21, boom.z), '#9a9ea4'])
  metal.push([cylinder(0.005, 0.005, 0.7, 0, 0, 0, 5).rotateZ(-0.6).translate(boom.x + 0.55, boom.y + 0.45, boom.z - 0.05), '#b0b4b8'])

  // Cooler under the shelf, with a pizza box on the lid.
  enamel.push([rounded(1.4, 0.74, 0.7, 0.06, 7.9, floor + 0.37, wall + 0.42, 3), '#2d6aa0'])
  enamel.push([rounded(1.46, 0.13, 0.74, 0.05, 7.9, floor + 0.8, wall + 0.42, 3), '#e6ecef'])
  for (const side of [-1, 1]) enamel.push([rounded(0.08, 0.06, 0.3, 0.02, 7.9 + side * 0.74, floor + 0.62, wall + 0.42, 2), '#e6ecef'])
  matte.push([box(0.9, 0.05, 0.9, 7.75, floor + 0.892, wall + 0.46).rotateY(0), '#b89a6a'])

  // Cans around the floor: standing, tipped, crushed.
  can(5.2, floor, -7.6, '#b8322a')
  can(-5.6, floor, -7.8, '#d4a72c')
  can(-6.2, floor, -7.2, '#2f5fa8', true, 0.7)
  // Moved clear of the dog's bed by the right wall (roomDog.ts).
  can(8.6, floor, -6.9, '#bfc5c9', true, 2.2)
  can(-10.4, floor, -4.8, '#b8322a')
  can(10.8, floor, -2.6, '#2f8f4e')
  {
    const crushed = splitColor(new THREE.LatheGeometry(CAN_PROFILE, 14), 0.205, '#9aa0a6', '#c4c8cc')
    crushed.scale(1.15, 0.35, 0.8).rotateZ(0.3).translate(4.6, floor + 0.03, -7.4)
    cans.push([crushed, null])
  }

  // ---- Ceiling: lay-in tiles, a drywall soffit, a duct and two pipes ------
  matte.push([box(24.76, 0.55, 0.9, 0, ceilingY - 0.275, wall + 0.45), '#9a948a'])
  metal.push([box(24.76, 0.42, 0.8, 0, ceilingY - 0.3, -6.2), '#948f88'])
  for (let x = -11.5; x <= 11.5; x += 1.6) metal.push([box(0.05, 0.46, 0.84, x, ceilingY - 0.3, -6.2), '#827d76'])
  metal.push([cylinder(0.035, 0.035, 24.76, 0, 0, 0, 10).rotateZ(Math.PI / 2).translate(0, ceilingY - 0.14, -7.9), '#b06e44'])
  matte.push([cylinder(0.06, 0.06, 24.76, 0, 0, 0, 12).rotateZ(Math.PI / 2).translate(0, ceilingY - 0.16, -7.45), '#c9c6bc'])
  for (let x = -10; x <= 10; x += 4) {
    metal.push([cylinder(0.045, 0.045, 0.05, 0, 0, 0, 10).rotateZ(Math.PI / 2).translate(x, ceilingY - 0.14, -7.9), '#6a6e72'])
    metal.push([box(0.02, 0.12, 0.02, x, ceilingY - 0.06, -7.9), '#6a6e72'])
  }
  const ceilingSet = createSurfaceSet(build.textures, 'basement-ceiling', [10, 8], 16)
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(25, 20.85).rotateX(Math.PI / 2).translate(0, ceilingY, 0.975),
    new THREE.MeshStandardMaterial({
      map: ceilingSet.map,
      normalMap: ceilingSet.normalMap,
      roughnessMap: ceilingSet.roughnessMap,
      // Warm-biased: the only light reaching the tiles is felt-green bounce, which made them olive.
      color: '#65564a',
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0.2,
    })
  )
  ceiling.name = 'theme-ceiling'
  build.group.add(ceiling)

  // ---- Wall art: framed and glazed posters, calendar, pennant, dartboard --
  const atlas = createBasementAtlasTexture(build.textures)
  const art: THREE.BufferGeometry[] = []
  const glass: THREE.BufferGeometry[] = []
  const frame = (rect: AtlasRect, width: number, x: number, y: number, color: string) => {
    const height = (width * rect.h) / rect.w
    const fw = 0.075
    const fd = 0.055
    art.push(atlasUv(new THREE.PlaneGeometry(width, height), rect).translate(x, y, wall + 0.014))
    matte.push([box(width + 0.02, height + 0.02, 0.012, x, y, wall + 0.006), '#3a3630'])
    for (const [w, h, dx, dy] of [
      [width + fw * 2, fw, 0, height / 2 + fw / 2],
      [width + fw * 2, fw, 0, -height / 2 - fw / 2],
      [fw, height, -width / 2 - fw / 2, 0],
      [fw, height, width / 2 + fw / 2, 0],
    ] as const) {
      trimDecor.push([boxUv(rounded(w, h, fd, 0.012, x + dx, y + dy, wall + fd / 2, 2)), color])
    }
    glass.push(new THREE.PlaneGeometry(width + 0.01, height + 0.01).translate(x, y, wall + fd - 0.014))
    decorStrips.push(...wallHangShadow(x, y, width + fw * 2, height + fw * 2, fd, wall))
  }
  frame(BASEMENT_ATLAS.posterA, 1.55, -4.6, 2.1, '#1d1814')
  frame(BASEMENT_ATLAS.posterB, 1.55, 3.4, 2.15, '#b69458')
  // Calendar on a nail, its pages curling away from the wall at the bottom.
  {
    const rect = BASEMENT_ATLAS.calendar
    const width = 0.78
    const height = (width * rect.h) / rect.w
    const sheet = atlasUv(new THREE.PlaneGeometry(width, height, 1, 8), rect)
    const position = sheet.getAttribute('position')
    for (let index = 0; index < position.count; index += 1) {
      const t = 0.5 - position.getY(index) / height
      position.setZ(index, 0.045 * t * t)
    }
    sheet.computeVertexNormals()
    art.push(sheet.translate(-7.0, 1.4, wall + 0.008))
    metal.push([cylinder(0.008, 0.008, 0.05, 0, 0, 0, 6).rotateX(Math.PI / 2).translate(-7.0, 1.4 + height / 2 - 0.03, wall + 0.03), '#8a8e92'])
  }
  // Pennant, tacked at its two inner corners with a gentle wave.
  {
    const rect = BASEMENT_ATLAS.pennant
    const width = 1.5
    const height = (width * rect.h) / rect.w
    const flag = atlasUv(new THREE.PlaneGeometry(width, height, 10, 1), rect)
    const position = flag.getAttribute('position')
    for (let index = 0; index < position.count; index += 1) {
      const t = position.getX(index) / width + 0.5
      position.setZ(index, Math.sin(t * Math.PI * 1.6) * 0.035 * t)
    }
    flag.computeVertexNormals()
    art.push(flag.translate(-7.2, 3.7, wall + 0.012))
    for (const dy of [height / 2 - 0.05, -height / 2 + 0.05]) {
      metal.push([cylinder(0.018, 0.018, 0.012, 0, 0, 0, 10).rotateX(Math.PI / 2).translate(-7.2 - width / 2 + 0.05, 3.7 + dy, wall + 0.02), '#c8a040'])
    }
  }
  // Dartboard: sisal board with a cabinet-less rim, face from the atlas, three darts stuck in.
  const board = new THREE.Vector3(6.2, 3.9, wall)
  matte.push([cylinder(0.56, 0.56, 0.07, 0, 0, 0, 48).rotateX(Math.PI / 2).translate(board.x, board.y, wall + 0.035), '#2e231a'])
  matte.push([new THREE.TorusGeometry(0.56, 0.012, 6, 48).translate(board.x, board.y, wall + 0.07), '#141414'])
  art.push(circleAtlasUv(new THREE.CircleGeometry(0.55, 48), BASEMENT_ATLAS.dartboard).translate(board.x, board.y, wall + 0.072))
  const dart = new THREE.Matrix4()
  const dartTilt = new THREE.Matrix4()
  for (const [dx, dy, tiltX, tiltY, flight] of [
    [0.05, 0.12, -0.18, 0.08, '#b8322a'],
    [-0.16, -0.06, -0.12, -0.1, '#b8322a'],
    [0.21, -0.19, -0.22, 0.14, '#1c1c1c'],
  ] as const) {
    dart.makeTranslation(board.x + dx, board.y + dy, wall + 0.072)
    dartTilt.makeRotationFromEuler(new THREE.Euler(tiltX, tiltY, 0))
    dart.multiply(dartTilt)
    const along = (geometry: THREE.BufferGeometry, z: number) => geometry.rotateX(Math.PI / 2).translate(0, 0, z).applyMatrix4(dart)
    metal.push([along(cylinder(0.002, 0.004, 0.04, 0, 0, 0, 6), 0.0), '#c8ccd0'])
    metal.push([along(cylinder(0.011, 0.009, 0.075, 0, 0, 0, 10), 0.055), '#7d8288'])
    matte.push([along(cylinder(0.005, 0.005, 0.06, 0, 0, 0, 6), 0.12), '#141414'])
    matte.push([new THREE.BoxGeometry(0.06, 0.002, 0.055).translate(0, 0, 0.165).applyMatrix4(dart), flight])
    matte.push([new THREE.BoxGeometry(0.002, 0.06, 0.055).translate(0, 0, 0.165).applyMatrix4(dart), flight])
  }
  const artMerged = mergeGeometries(art.map(geometry => {
    const next = geometry.index ? geometry.toNonIndexed() : geometry
    if (next !== geometry) geometry.dispose()
    return next
  }), false)
  art.forEach(geometry => geometry.dispose())
  plain(artMerged, ageWallArt(new THREE.MeshStandardMaterial({
    map: atlas,
    normalMap: createBasementAtlasNormal(build.textures),
    roughness: 0.82,
    metalness: 0,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
  })), build.decor, 'theme-wall-art')
  // Picture glass: only its reflections are added on top of the prints.
  const glassMerged = mergeGeometries(glass, false)
  glass.forEach(geometry => geometry.dispose())
  const glassMesh = plain(glassMerged, new THREE.MeshPhysicalMaterial({
    color: '#000000',
    // The smudge map carries the roughness (clean glass ~0.07, prints and dust up to ~0.6).
    roughness: 1,
    roughnessMap: createGlassSmudgeTexture(build.textures),
    metalness: 0,
    specularIntensity: 1,
    envMapIntensity: 1.6,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }), build.decor, 'theme-picture-glass')
  if (glassMesh) glassMesh.renderOrder = 2

  // ---- Braided rug (shell: survives the chill room) ------------------------
  {
    const rx = 9.2
    const rz = 7.3
    const thickness = 0.009
    const top = new THREE.CircleGeometry(1, 128).rotateX(-Math.PI / 2).scale(rx, 1, rz).translate(0, floor + thickness, 0)
    const rim = new THREE.CylinderGeometry(1, 1, thickness, 128, 1, true).scale(rx, 1, rz).translate(0, floor + thickness / 2, 0)
    const rimUv = rim.getAttribute('uv')
    const rimPosition = rim.getAttribute('position')
    for (let index = 0; index < rimUv.count; index += 1) {
      const angle = Math.atan2(rimPosition.getZ(index) / rz, rimPosition.getX(index) / rx)
      // CircleGeometry rotated flat maps world -z to texture +v.
      rimUv.setXY(index, 0.5 + Math.cos(angle) * 0.497, 0.5 - Math.sin(angle) * 0.497)
    }
    const geometry = mergeGeometries([top, rim], false)
    top.dispose()
    rim.dispose()
    const rugSet = createBasementRugSet(build.textures, 16)
    const rug = plain(geometry, new THREE.MeshPhysicalMaterial({
      map: rugSet.map,
      // Worn and dusty: at full albedo the rug under the camera-side fill was the loudest,
      // most saturated thing in the spectator and wide views.
      color: '#a89c90',
      normalMap: rugSet.normalMap,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughness: 0.94,
      metalness: 0,
      sheen: 0.6,
      sheenRoughness: 0.7,
      sheenColor: new THREE.Color('#8a6a50'),
      envMapIntensity: 0.25,
    }), build.group, 'theme-rug')
    if (rug) {
      rug.receiveShadow = true
      ageRug(rug.material as THREE.MeshPhysicalMaterial)
    }
  }

  // ---- The rest of the room: paneling sheets, the fourth wall, the neon -----
  const fullDepth = BASEMENT_FRONT_Z - wall
  buildPanelingSheets(kit, [
    { origin: new THREE.Vector3(-BASEMENT_SIDE_X, floor, wall), along: new THREE.Vector3(1, 0, 0), normal: new THREE.Vector3(0, 0, 1), length: BASEMENT_SIDE_X * 2 },
    { origin: new THREE.Vector3(-BASEMENT_SIDE_X, floor, BASEMENT_FRONT_Z), along: new THREE.Vector3(0, 0, -1), normal: new THREE.Vector3(1, 0, 0), length: fullDepth },
    // Right wall: no seam batten across the stair door (z 8.7..10.9, measured along the run from the back corner).
    { origin: new THREE.Vector3(BASEMENT_SIDE_X, floor, wall), along: new THREE.Vector3(0, 0, 1), normal: new THREE.Vector3(-1, 0, 0), length: fullDepth, noBatten: [[8.7 - wall, 10.9 - wall]] },
    { origin: new THREE.Vector3(BASEMENT_SIDE_X, floor, BASEMENT_FRONT_Z), along: new THREE.Vector3(-1, 0, 0), normal: new THREE.Vector3(0, 0, -1), length: BASEMENT_SIDE_X - BASEMENT_BLOCK_END_X },
  ])
  buildBasementBackHalf(kit)
  // Off to the right of the bulb: centred, the bare bulb hung right in front of the sign
  // from the spectator and wide views and its glare ate the first letters.
  if (neon) buildNeonTubes(kit, neon, new THREE.Vector3(2.85, 4.9, wall))

  // ---- Merge the buckets ---------------------------------------------------
  const trimSet = createTrimWoodSet(build.textures, 16)
  const woodMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: trimSet.map,
    normalMap: trimSet.normalMap,
    roughnessMap: trimSet.roughnessMap,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.4,
  })
  const trimMesh = plain(mergeColored(trim), woodMaterial, build.group, 'theme-basement-trim')
  if (trimMesh) trimMesh.receiveShadow = true
  plain(mergeColored(trimDecor), woodMaterial, build.decor, 'theme-basement-woodwork')
  // Corduroy and canvas: the paneling's groove normals at a tiny scale read as wales.
  const fabricMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.95,
    metalness: 0,
    sheen: 1,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color('#9c8670'),
    envMapIntensity: 0.3,
    normalScale: new THREE.Vector2(0.55, 0.55),
  })
  fabricMaterial.userData.shellMaps = { from: 'backWall', keys: ['normalMap'] }
  plain(mergeColored(fabric.map(([geometry, color]) => [boxUv(geometry, 0.6), color] as const)), fabricMaterial, build.decor, 'theme-basement-fabric')
  // Painted cinder block: the slab's relief and roughness maps (shared by themeApply) read as block face.
  const blockMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.3 })
  blockMaterial.userData.shellMaps = { from: 'floor', keys: ['normalMap', 'roughnessMap'] }
  const blockMesh = plain(mergeColored(blocks), blockMaterial, build.group, 'theme-block-wall')
  if (blockMesh) blockMesh.receiveShadow = true
  const litMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })
  plain(mergeColored(lit), litMaterial, build.decor, 'theme-basement-lit')
  const glowMaterial = new THREE.MeshBasicMaterial({
    map: createRadialGlowTexture(build.textures, '255, 255, 255', 1),
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  })
  const glowMesh = plain(mergeColored(glows), glowMaterial, build.fx, 'theme-basement-glows')
  if (glowMesh) glowMesh.renderOrder = 2
  plain(mergeColored(matte), vertexColorMaterial({ roughness: 0.74 }), build.decor, 'theme-basement-props')
  plain(mergeColored(enamel), createAgedEnamelMaterial(), build.decor, 'theme-basement-enamel')
  // Dull galvanized/painted metal: at roughness 0.3 the ceiling duct mirrored the felt and
  // read as a teal stripe across the ceiling.
  plain(mergeColored(metal), vertexColorMaterial({ roughness: 0.5, metalness: 1, envMapIntensity: 0.5 }), build.decor, 'theme-basement-metal')
  plain(mergeColored(cans), new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.32,
    metalness: 0.55,
    clearcoat: 0.7,
    clearcoatRoughness: 0.08,
    envMapIntensity: 0.9,
  }), build.decor, 'theme-basement-cans')

  // ---- Baked occlusion in the inside corners and under the big props -------
  // Inset past the paneling sheets (0.0025 off the walls).
  const inset = 0.006
  const sx = BASEMENT_SIDE_X - inset
  const wz = wall + inset
  const span = ceilingY - floor
  const depth = BASEMENT_FRONT_Z - wall
  strips.push(
    // Above the baseboards.
    { origin: new THREE.Vector3(-sx, floor + 0.285, wz), along: new THREE.Vector3(sx * 2, 0, 0), across: new THREE.Vector3(0, 0.75, 0), alpha: 0.26 },
    { origin: new THREE.Vector3(-sx, floor + 0.285, wall), along: new THREE.Vector3(0, 0, depth), across: new THREE.Vector3(0, 0.75, 0), alpha: 0.26 },
    { origin: new THREE.Vector3(sx, floor + 0.285, wall), along: new THREE.Vector3(0, 0, depth), across: new THREE.Vector3(0, 0.75, 0), alpha: 0.26 },
    // Under the ceiling, on the walls and on the ceiling itself.
    { origin: new THREE.Vector3(-sx, ceilingY - 0.1, wall), along: new THREE.Vector3(0, 0, depth), across: new THREE.Vector3(0, -0.9, 0), alpha: 0.3 },
    { origin: new THREE.Vector3(sx, ceilingY - 0.1, wall), along: new THREE.Vector3(0, 0, depth), across: new THREE.Vector3(0, -0.9, 0), alpha: 0.3 },
    { origin: new THREE.Vector3(-sx + 0.1, ceilingY - inset, wall), along: new THREE.Vector3(0, 0, depth), across: new THREE.Vector3(1, 0, 0), alpha: 0.28 },
    { origin: new THREE.Vector3(sx - 0.1, ceilingY - inset, wall), along: new THREE.Vector3(0, 0, depth), across: new THREE.Vector3(-1, 0, 0), alpha: 0.28 },
    // Vertical inside corners, both faces of each.
    { origin: new THREE.Vector3(-sx, floor, wz), along: new THREE.Vector3(0, span, 0), across: new THREE.Vector3(0.85, 0, 0), alpha: 0.3 },
    { origin: new THREE.Vector3(-sx, floor, wall), along: new THREE.Vector3(0, span, 0), across: new THREE.Vector3(0, 0, 0.85), alpha: 0.3 },
    { origin: new THREE.Vector3(sx, floor, wz), along: new THREE.Vector3(0, span, 0), across: new THREE.Vector3(-0.85, 0, 0), alpha: 0.3 },
    { origin: new THREE.Vector3(sx, floor, wall), along: new THREE.Vector3(0, span, 0), across: new THREE.Vector3(0, 0, 0.85), alpha: 0.3 },
    // Floor along the walls: the lounge's carpet occlusion starts at z -9.25 and x +-12.0, so fill the strip up to the baseboards.
    { origin: new THREE.Vector3(-sx, floor + 0.013, wall + 0.05), along: new THREE.Vector3(sx * 2, 0, 0), across: new THREE.Vector3(0, 0, -9.25 - wall - 0.05), alpha: 0.62, flat: true },
    { origin: new THREE.Vector3(-sx + 0.05, floor + 0.013, wall), along: new THREE.Vector3(0, 0, depth), across: new THREE.Vector3(sx - 0.05 - 12.0, 0, 0), alpha: 0.62, flat: true },
    { origin: new THREE.Vector3(sx - 0.05, floor + 0.013, wall), along: new THREE.Vector3(0, 0, depth), across: new THREE.Vector3(-(sx - 0.05 - 12.0), 0, 0), alpha: 0.62, flat: true },
  )
  // Occlusion that belongs to props (soffit, fridge, cooler) hides with them in the chill room.
  decorStrips.push(
    { origin: new THREE.Vector3(-sx, ceilingY - 0.55, wz), along: new THREE.Vector3(sx * 2, 0, 0), across: new THREE.Vector3(0, -0.7, 0), alpha: 0.26 },
    { origin: new THREE.Vector3(-sx, ceilingY - inset, wall + 0.9), along: new THREE.Vector3(sx * 2, 0, 0), across: new THREE.Vector3(0, 0, 1), alpha: 0.28 },
    ...contactPad(fridge.x, fridge.z, 1.7, 1.5, 0.45, 0.6),
    ...contactPad(7.9, wall + 0.42, 1.4, 0.7, 0.3, 0.5),
  )
  const occlusionMaterial = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })
  const occlusion = plain(occlusionGeometry(strips), occlusionMaterial, build.group, 'theme-basement-occlusion')
  if (occlusion) occlusion.renderOrder = 1
  const propOcclusion = plain(occlusionGeometry(decorStrips), occlusionMaterial, build.decor, 'theme-prop-occlusion')
  if (propOcclusion) propOcclusion.renderOrder = 1


  // ---- The bare bulb: cloth cord, porcelain canopy, bakelite socket, brass
  // screw base, clear glass envelope and a glowing squirrel-cage filament.
  const bulb = new THREE.Vector3(0, 4.5, -3.2)
  const cordTop = ceilingY - bulb.y
  const cordCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.36, 0),
    new THREE.Vector3(0.012, cordTop * 0.35, 0.006),
    new THREE.Vector3(0.018, cordTop * 0.7, -0.004),
    new THREE.Vector3(0, cordTop, 0),
  ])
  const hardware: ColoredPart[] = [
    [new THREE.TubeGeometry(cordCurve, 24, 0.011, 6, false).translate(bulb.x, bulb.y, bulb.z), '#2a1d14'],
    [new THREE.LatheGeometry([[0, -0.05], [0.07, -0.045], [0.09, -0.02], [0.095, 0]].map(([r, y]) => new THREE.Vector2(r!, y!)), 20)
      .translate(bulb.x, ceilingY, bulb.z), '#d8d2c4'],
    // Bakelite socket with ribs.
    [new THREE.LatheGeometry([
      [0.036, 0.2], [0.05, 0.205], [0.052, 0.23], [0.048, 0.235], [0.052, 0.255], [0.048, 0.26],
      [0.052, 0.285], [0.05, 0.31], [0.035, 0.34], [0.014, 0.36], [0.012, 0.37],
    ].map(([r, y]) => new THREE.Vector2(r!, y!)), 20).translate(bulb.x, bulb.y, bulb.z), '#1a1410'],
  ]
  const threads: Array<[number, number]> = [[0.033, 0.098]]
  for (let ridge = 0; ridge < 5; ridge += 1) threads.push([0.038, 0.108 + ridge * 0.018], [0.034, 0.117 + ridge * 0.018])
  threads.push([0.04, 0.2])
  const bulbMetal: ColoredPart[] = [
    [new THREE.LatheGeometry(threads.map(([r, y]) => new THREE.Vector2(r, y)), 20).translate(bulb.x, bulb.y, bulb.z), '#b08a4a'],
  ]
  plain(mergeColored(hardware), vertexColorMaterial({ roughness: 0.55, envMapIntensity: 0.5 }), build.decor, 'theme-bulb-cord')
  // Brass bead pull-chain off the socket's side, with a little pull at the end.
  for (let bead = 0; bead < 30; bead += 1) {
    const sway = Math.sin(bead * 0.18) * 0.012
    bulbMetal.push([new THREE.SphereGeometry(0.0065, 6, 4).translate(bulb.x + 0.056 + sway, bulb.y + 0.26 - bead * 0.019, bulb.z + 0.01), '#b08a4a'])
  }
  bulbMetal.push([cylinder(0.011, 0.014, 0.06, bulb.x + 0.056 + Math.sin(29 * 0.18) * 0.012, bulb.y + 0.26 - 30 * 0.019 - 0.02, bulb.z + 0.01, 8), '#8a6a36'])
  plain(mergeColored(bulbMetal), vertexColorMaterial({ roughness: 0.32, metalness: 1, envMapIntensity: 0.9 }), build.decor, 'theme-bulb-base')

  // Filament: a squirrel cage of hot wire plus the brightest core where it bunches.
  const cage: THREE.Vector3[] = []
  const loops = 8
  for (let index = 0; index < loops * 2; index += 1) {
    const angle = (index / (loops * 2)) * Math.PI * 2
    const topRow = index % 2 === 0
    cage.push(new THREE.Vector3(Math.cos(angle) * (topRow ? 0.026 : 0.034), topRow ? 0.035 : -0.055, Math.sin(angle) * (topRow ? 0.026 : 0.034)))
  }
  const filamentParts = [
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cage, true), 128, 0.0035, 4, true).translate(bulb.x, bulb.y, bulb.z),
    new THREE.SphereGeometry(0.022, 10, 8).scale(1, 1.6, 1).translate(bulb.x, bulb.y - 0.01, bulb.z),
  ].map(geometry => {
    const next = geometry.index ? geometry.toNonIndexed() : geometry
    for (const name of Object.keys(next.attributes)) if (name !== 'position') next.deleteAttribute(name)
    return next
  })
  const filamentMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffcf8a').multiplyScalar(9), toneMapped: false })
  filamentMaterial.fog = false
  const filament = plain(mergeGeometries(filamentParts, false), filamentMaterial, build.decor, 'theme-bulb-filament')
  filamentParts.forEach(geometry => geometry.dispose())
  if (filament) filament.renderOrder = 2

  // Clear A19 envelope, lit warm from inside.
  const envelope = new THREE.LatheGeometry([
    [0, -0.157], [0.04, -0.152], [0.075, -0.135], [0.1, -0.1], [0.108, -0.06], [0.105, -0.03],
    [0.085, 0.02], [0.05, 0.055], [0.037, 0.085], [0.034, 0.1],
  ].map(([r, y]) => new THREE.Vector2(r!, y!)), 32).translate(bulb.x, bulb.y, bulb.z)
  const glassMaterial = new THREE.MeshPhysicalMaterial({
    color: '#fff1dc',
    roughness: 0.06,
    metalness: 0,
    transparent: true,
    opacity: 0.38,
    emissive: '#ffb766',
    emissiveIntensity: 2.2,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    envMapIntensity: 1.5,
    depthWrite: false,
  })
  const bulbMesh = plain(envelope, glassMaterial, build.decor, 'theme-bulb')
  if (bulbMesh) bulbMesh.renderOrder = 3

  const cone = createLightCone('#ffb55e', 0.075, bulb.y - 0.45, 2.7, 0.04)
  cone.position.copy(bulb)
  build.fx.add(cone)
  // A touch hotter: from the seat the bare bulb read as a dim ornament, not the room's only light.
  const halo = createGlowSprite(createRadialGlowTexture(build.textures, '255, 196, 122', 0.68), 2.4, 'theme-bulb-halo')
  halo.position.copy(bulb)
  build.fx.add(halo)
  const random = seeded(0xd057)
  const motes = new Float32Array(64 * 3)
  for (let index = 0; index < 64; index += 1) {
    const along = 0.1 + random() * 0.8
    const radius = Math.sqrt(random()) * (0.2 + along * 2.4)
    const angle = random() * Math.PI * 2
    motes[index * 3] = bulb.x + Math.cos(angle) * radius
    motes[index * 3 + 1] = bulb.y - along * (bulb.y - 0.5)
    motes[index * 3 + 2] = bulb.z + Math.sin(angle) * radius
  }
  build.fx.add(createTwinklePoints(motes, {
    map: createSparkleTexture(build.textures), color: '#ffc880', size: 22, speed: 0.5, base: 0.3, seed: 0x7a11,
  }, 'theme-dust'))
  build.fx.add(createFloorPool(createRadialGlowTexture(build.textures, '255, 170, 90', 0.26), 15, 11, 0, -1.2, 'theme-floor-pool'))
}

// ---------------------------------------------------------------------------

/** Builds the room's prop set (the basement). Returns null when there is none. */
export function buildThemeProps(id: ThemePropsId | null, neon: NeonSpec | null): ThemeBuild | null {
  if (!id) return null
  const build = createBuild()
  buildBasement(build, neon)
  return build
}

/**
 * Frees everything the build owns: geometries, materials (with any maps they
 * hold that the build created) and the textures it painted. Safe to call twice.
 */
export function disposeThemeBuild(build: ThemeBuild) {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  build.group.traverse(object => {
    const target = object as THREE.Mesh
    // Sprites share one module-level geometry: never dispose it.
    if (target.geometry && !(object as THREE.Sprite).isSprite) geometries.add(target.geometry)
    if ((object as THREE.InstancedMesh).isInstancedMesh) (object as THREE.InstancedMesh).dispose()
    const list = Array.isArray(target.material) ? target.material : target.material ? [target.material] : []
    list.forEach(material => materials.add(material))
  })
  build.group.removeFromParent()
  geometries.forEach(geometry => geometry.dispose())
  materials.forEach(material => material.dispose())
  build.textures.forEach(texture => texture.dispose())
  build.textures.length = 0
  build.neonMaterials.length = 0
}
