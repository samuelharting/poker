import * as THREE from 'three'
import { FELT_TOP_Y, RAIL_PEAK_Y, RAIL_WIDTH } from './tableArt'
import { TABLE_FELT_SEMI_AXIS_X, TABLE_FELT_SEMI_AXIS_Z } from './tableWagerLayout'

/**
 * Cinematic effects for the lounge: a soft light cone over the felt,
 * confetti bursts for winners, and an all-in shockwave.
 * Everything is pooled and allocation-free per frame.
 */

export interface LightCone {
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
}

const HAZE_VERTEX = /* glsl */ `
  varying float vHeight;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vAngle;
  void main() {
    vHeight = position.y;
    vAngle = atan(position.x, position.z);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`

const HAZE_FRAGMENT = /* glsl */ `
  uniform vec3 color;
  uniform float intensity;
  uniform float height;
  uniform float time;
  uniform float seed;
  varying float vHeight;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vAngle;
  void main() {
    float along = clamp(-vHeight / height, 0.0, 1.0);
    float facing = abs(dot(vNormal, vView));
    float edge = smoothstep(0.0, 0.65, facing);
    // Fades out well above the felt so the cone never washes the board cards.
    float fade = smoothstep(0.0, 0.25, along) * (1.0 - smoothstep(0.45, 0.9, along));
    // Shafts: slow angular streaks, as if dust and smoke were catching the beam unevenly.
    float streak = 0.72
      + 0.16 * sin(vAngle * 9.0 + seed + time * 0.11 + along * 2.0)
      + 0.12 * sin(vAngle * 17.0 - seed * 1.7 - time * 0.07);
    gl_FragColor = vec4(color * intensity * edge * fade * streak, 1.0);
  }
`

function createHazeMaterial(intensity: number, height: number, seed: number) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      color: { value: new THREE.Color('#ffe2b0') },
      intensity: { value: intensity },
      height: { value: height },
      time: { value: 0 },
      seed: { value: seed },
    },
    vertexShader: HAZE_VERTEX,
    fragmentShader: HAZE_FRAGMENT,
  })
}

/** Slow dust motes drifting through the beams: one Points draw, animated entirely in the vertex shader. */
function createDustMotes(height: number, centres: ReadonlyArray<readonly [number, number, number]>) {
  const count = 56
  const positions = new Float32Array(count * 3)
  const phases = new Float32Array(count * 3)
  let seed = 0xd057
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 0x100000000
  }
  for (let index = 0; index < count; index += 1) {
    const [cx, cy, cz] = centres[index % centres.length]!
    const along = 0.12 + random() * 0.7
    const spread = 0.35 + along * 1.6
    const angle = random() * Math.PI * 2
    const radius = Math.sqrt(random()) * spread
    positions[index * 3] = cx + Math.cos(angle) * radius
    positions[index * 3 + 1] = cy - along * height
    positions[index * 3 + 2] = cz + Math.sin(angle) * radius
    phases[index * 3] = random() * Math.PI * 2
    phases[index * 3 + 1] = 0.05 + random() * 0.09
    phases[index * 3 + 2] = 0.5 + random() * 1.4
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('phase', new THREE.BufferAttribute(phases, 3))
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { time: { value: 0 }, span: { value: height * 0.8 } },
    vertexShader: /* glsl */ `
      attribute vec3 phase;
      uniform float time;
      uniform float span;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        // Rise slowly and wrap; sway sideways.
        p.y += mod(time * phase.y * 1.6 + phase.x * 3.0, span) - span * 0.5;
        p.x += sin(time * 0.31 * phase.z + phase.x) * 0.22;
        p.z += cos(time * 0.27 * phase.z + phase.x * 1.7) * 0.22;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(26.0 / max(0.5, -mv.z), 1.0, 2.6);
        vAlpha = 0.45 + 0.55 * sin(time * (0.6 + phase.z * 0.5) + phase.x * 5.0) * sin(time * 0.37 + phase.x);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.1, d) * max(vAlpha, 0.0);
        gl_FragColor = vec4(vec3(1.0, 0.86, 0.6) * a * 0.32, 1.0);
      }
    `,
  })
  const points = new THREE.Points(geometry, material)
  points.name = 'dust-motes'
  points.frustumCulled = false
  points.renderOrder = 6
  return points
}

/**
 * A soft additive cone from the overhead lamp down to the felt, with two
 * thinner beams under the pendant shades and a scatter of dust motes drifting
 * through all three. The hazes are children of the main cone, so they share
 * its placement, animation and disposal.
 */
export function createLightCone(scene: THREE.Scene, apex: THREE.Vector3, baseY: number, baseRadius: number): LightCone {
  const height = apex.y - baseY
  const geometry = new THREE.CylinderGeometry(0.35, baseRadius, height, 48, 1, true)
  geometry.translate(0, -height / 2, 0)
  const material = createHazeMaterial(0.06, height, 0)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'light-cone'
  mesh.position.copy(apex)
  mesh.renderOrder = 5

  // Pendant beams: the two lamps at x = +-2.6 (see createPendantLamp).
  const pendantHeight = 7.0 - baseY
  const pendantGeometry = new THREE.CylinderGeometry(0.5, 1.45, pendantHeight, 32, 1, true)
  pendantGeometry.translate(0, -pendantHeight / 2, 0)
  const hazes: THREE.ShaderMaterial[] = [material]
  const pendantOffsets: Array<readonly [number, number, number]> = []
  for (const [side, seed] of [[-1, 1.7], [1, 4.1]] as const) {
    const pendantMaterial = createHazeMaterial(0.03, pendantHeight, seed)
    // Far wall of the cone only: half the overdraw, same look from outside.
    pendantMaterial.side = THREE.BackSide
    const beam = new THREE.Mesh(pendantGeometry, pendantMaterial)
    beam.name = 'pendant-haze'
    beam.position.set(side * 2.6 - apex.x, 7.0 - apex.y, -0.4 - apex.z)
    beam.renderOrder = 5
    mesh.add(beam)
    hazes.push(pendantMaterial)
    pendantOffsets.push([beam.position.x, beam.position.y, beam.position.z])
  }
  const motes = createDustMotes(height, [[0, 0, 0], ...pendantOffsets])
  mesh.add(motes)
  mesh.userData.hazes = hazes
  mesh.userData.motes = motes.material
  scene.add(mesh)

  return { mesh, material }
}

export function animateLightCone(cone: LightCone, time: number, reducedMotion: boolean, boost: number) {
  const intensity = 0.032 + boost * 0.018 + (reducedMotion ? 0 : Math.sin(time * 0.7) * 0.004)
  cone.material.uniforms.intensity!.value = intensity
  const hazes = cone.mesh.userData.hazes as THREE.ShaderMaterial[] | undefined
  const drift = reducedMotion ? 0 : time
  if (hazes) {
    for (let index = 0; index < hazes.length; index += 1) {
      const haze = hazes[index]!
      haze.uniforms.time!.value = drift
      // Pendant beams ride at about half the main cone's strength.
      if (index > 0) haze.uniforms.intensity!.value = intensity * 0.5
    }
  }
  const motes = cone.mesh.userData.motes as THREE.ShaderMaterial | undefined
  if (motes) motes.uniforms.time!.value = drift
}

export function disposeLightCone(cone: LightCone) {
  cone.mesh.removeFromParent()
  const seen = new Set<THREE.BufferGeometry>()
  cone.mesh.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.geometry || seen.has(mesh.geometry)) return
    seen.add(mesh.geometry)
    mesh.geometry.dispose()
    ;(mesh.material as THREE.Material).dispose()
  })
  cone.material.dispose()
}

// ---------------------------------------------------------------------------
// Basement air: volumetric bulb haze, dust motes and cigar smoke

/** Where the basement's bare bulb hangs (themeProps buildBasement) and the ceiling its cord hangs from. */
export const BASEMENT_BULB_POSITION: readonly [number, number, number] = [0, 4.5, -3.2]
export const BASEMENT_CORD_PIVOT_Y = 7.6
/** Haze, motes and smoke fade out below this height: above the seated heads, never over cards or faces. */
export const AIR_FLOOR_Y = 2.55
/** Beam half-angle (tan) of the bulb haze cone. */
export const HAZE_CONE_TAN = 0.62
/** Additive strength of the noisy beam and of the smooth glow around the bulb. */
export const HAZE_BEAM_INTENSITY = 0.15
export const HAZE_GLOW_INTENSITY = 0.022
/** Ray-march steps per tier (0 = top). */
export const HAZE_STEPS = [12, 6] as const
export const DUST_MOTE_COUNT = 150
export const SMOKE_WISP_INTENSITY = 0.11
/** Volume the haze hull encloses around the bulb. */
const HAZE_HULL_UP = 0.7
const HAZE_HULL_DOWN = 2.4
const HAZE_HULL_RADIUS = 1.75

const AIR_NOISE_GLSL = /* glsl */ `
  float airHash(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  float airNoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(airHash(i), airHash(i + vec3(1, 0, 0)), f.x), mix(airHash(i + vec3(0, 1, 0)), airHash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(airHash(i + vec3(0, 0, 1)), airHash(i + vec3(1, 0, 1)), f.x), mix(airHash(i + vec3(0, 1, 1)), airHash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z
    );
  }
  // How much of the bulb's beam reaches p (0 outside the cone or below the air floor).
  float airBeam(vec3 p, vec3 apex, vec3 axis, float coneTan, float floorY) {
    vec3 rel = p - apex;
    float along = dot(rel, axis);
    float radius = 0.12 + max(along, 0.0) * coneTan;
    float off = length(rel - axis * along) / radius;
    float inside = (1.0 - smoothstep(0.3, 1.0, off)) * smoothstep(-0.15, 0.1, along);
    return inside * smoothstep(floorY, floorY + 0.9, p.y) / (1.0 + 1.1 * along * along);
  }
`

const HAZE_VERTEX_WORLD = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

/**
 * Far wall of the hull only, depth-tested: wherever a head or the table sits
 * in front of it the haze simply is not drawn (never over faces or cards).
 * Along each view ray it integrates (1) a noisy, slowly drifting cone of lit
 * haze under the bulb and (2) a smooth analytic in-scatter glow around the
 * bulb itself. The "depth fade" is analytic: chord length through the cone,
 * inverse-square falloff from the bulb and the soft air floor.
 */
const HAZE_VOLUME_FRAGMENT = /* glsl */ `
  uniform vec3 color;
  uniform vec3 apex;
  uniform vec3 axis;
  uniform float coneTan;
  uniform float floorY;
  uniform float beam;
  uniform float glow;
  uniform float time;
  uniform float steps;
  uniform float chord;
  varying vec3 vWorld;
  ${AIR_NOISE_GLSL}
  void main() {
    vec3 toBack = vWorld - cameraPosition;
    float tBack = length(toBack);
    vec3 dir = toBack / max(tBack, 1e-4);
    float tFront = max(0.0, tBack - chord);
    // Analytic glow: integral of 1/d^2 from the bulb along the ray segment.
    float tc = dot(apex - cameraPosition, dir);
    float h = max(length(cameraPosition + dir * tc - apex), 0.06);
    float scatter = (atan((tBack - tc) / h) - atan((tFront - tc) / h)) / h;
    vec3 closest = cameraPosition + dir * clamp(tc, tFront, tBack);
    scatter *= smoothstep(floorY - 0.4, floorY + 1.2, closest.y);
    // Only rays passing close to the bulb glow, so the hull's outline never shows.
    scatter *= 1.0 - smoothstep(0.2, 0.55, h);
    // Noisy beam, ray-marched with a per-pixel jitter (the grain hides the rest).
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float stepLength = (tBack - tFront) / steps;
    vec3 drift = vec3(time * 0.021, time * 0.034, -time * 0.017);
    float density = 0.0;
    for (int i = 0; i < 12; i++) {
      if (float(i) >= steps) break;
      vec3 p = cameraPosition + dir * (tFront + (float(i) + jitter) * stepLength);
      float lit = airBeam(p, apex, axis, coneTan, floorY);
      if (lit <= 0.001) continue;
      float n = airNoise(p * 1.7 + drift) * 0.62 + airNoise(p * 4.3 - drift * 1.6) * 0.38;
      density += lit * (0.35 + 1.3 * n * n);
    }
    vec3 light = color * (beam * density * stepLength + glow * scatter);
    gl_FragColor = vec4(min(light, vec3(4.0)), 1.0);
  }
`

const MOTE_VERTEX = /* glsl */ `
  attribute vec4 phase;
  uniform float time;
  uniform vec3 apex;
  uniform vec3 axis;
  uniform float coneTan;
  uniform float floorY;
  uniform float span;
  uniform float pointScale;
  varying float vLight;
  ${AIR_NOISE_GLSL}
  void main() {
    vec3 p = position;
    // Slow Brownian-ish drift, a lazy rise or fall, wrapped inside the beam's height.
    p.x += sin(time * 0.13 * phase.z + phase.x) * 0.16 + sin(time * 0.31 + phase.x * 3.1) * 0.05;
    p.z += cos(time * 0.11 * phase.z + phase.x * 1.7) * 0.16 + sin(time * 0.27 + phase.x * 2.3) * 0.05;
    p.y = floorY + mod(p.y - floorY + time * phase.y, span);
    p += apex - vec3(${BASEMENT_BULB_POSITION.join(', ')});
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float lit = airBeam(p, apex, axis, coneTan, floorY);
    // Tumbling flecks catch the light now and then.
    float glint = pow(0.5 + 0.5 * sin(time * (0.7 + phase.w * 1.6) + phase.x * 9.0), 6.0);
    vLight = lit * (0.35 + 0.65 * glint) * smoothstep(floorY + span, floorY + span - 0.3, p.y);
    gl_PointSize = clamp(30.0 / max(0.5, -mv.z), 1.0, 2.2) * pointScale;
  }
`

const MOTE_FRAGMENT = /* glsl */ `
  uniform vec3 color;
  uniform float strength;
  varying float vLight;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = smoothstep(1.0, 0.15, d) * vLight * strength;
    if (a < 0.002) discard;
    gl_FragColor = vec4(color * a, 1.0);
  }
`

/** Cylindrical billboards (they turn about y to face the camera): one draw for every wisp. */
const SMOKE_VERTEX = /* glsl */ `
  attribute vec3 center;
  attribute vec3 shape;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying float vSeed;
  void main() {
    vec3 toCamera = cameraPosition - center;
    toCamera.y = 0.0;
    vec3 right = normalize(vec3(toCamera.z, 0.0, -toCamera.x) + vec3(1e-4, 0.0, 0.0));
    vec3 world = center + right * position.x * shape.x + vec3(0.0, position.y * shape.y, 0.0);
    vUv = position.xy + 0.5;
    vWorld = world;
    vSeed = shape.z;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`

const SMOKE_FRAGMENT = /* glsl */ `
  uniform vec3 color;
  uniform vec3 apex;
  uniform float strength;
  uniform float time;
  uniform float floorY;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying float vSeed;
  ${AIR_NOISE_GLSL}
  float fbm(vec3 p) {
    return airNoise(p) * 0.55 + airNoise(p * 2.07 + 3.1) * 0.3 + airNoise(p * 4.13 + 7.7) * 0.15;
  }
  void main() {
    float t = time * 0.045;
    vec3 p = vec3(vUv.x * 1.5, vUv.y * 2.0 - t * 1.4, vSeed * 7.3 + t * 0.6);
    // Domain-warped noise, folded into thin ridges: slow curling filaments.
    vec2 warp = vec2(fbm(p * 1.3), fbm(p * 1.3 + vec3(5.2, 1.7, 2.9)));
    float f = fbm(p + vec3(warp * 1.7, 0.0));
    float ridge = pow(1.0 - abs(f * 2.0 - 1.0), 4.0);
    // A plume: narrow where it rises, spreading and drifting as it climbs.
    float sway = (warp.x - 0.5) * 0.5 * vUv.y;
    float width = 0.1 + 0.3 * vUv.y;
    float across = (vUv.x - 0.5 - sway) / width;
    float plume = exp(-across * across);
    float envelope = smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
    float floorFade = smoothstep(floorY + 0.2, floorY + 0.75, vWorld.y);
    vec3 toBulb = vWorld - apex;
    float lit = 0.3 + 1.6 / (1.0 + 0.8 * dot(toBulb, toBulb));
    float a = ridge * plume * envelope * floorFade * lit * strength;
    if (a < 0.0015) discard;
    gl_FragColor = vec4(color * a, 1.0);
  }
`

/** Wisp centre (x, y, z) and size (width, height): above the felt, over the seated heads. */
const SMOKE_WISPS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [-1.4, 3.55, -1.5, 1.5, 1.9],
  [1.6, 3.7, -0.7, 1.4, 1.8],
  [0.35, 3.45, -2.4, 1.7, 2.0],
]

export interface BasementAir {
  group: THREE.Group
  haze: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  motes: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>
  smoke: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  /** Where the bulb sits with no sway (world). */
  bulb: THREE.Vector3
  /** Cord pivot at the ceiling (world). */
  pivot: THREE.Vector3
}

function airMaterial(parameters: THREE.ShaderMaterialParameters) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    ...parameters,
  })
}

/**
 * The basement's air, all additive and depth-write free (so the contact-shadow
 * AO pass leaves it out): a ray-marched haze cone under the bare bulb, ~150
 * dust motes lit only inside the beam, and three faint cigar-smoke wisps
 * curling over the table above head height. Three draw calls, no textures.
 */
export function createBasementAir(scene: THREE.Scene): BasementAir {
  const bulb = new THREE.Vector3(...BASEMENT_BULB_POSITION)
  const pivot = new THREE.Vector3(bulb.x, BASEMENT_CORD_PIVOT_Y, bulb.z)
  const group = new THREE.Group()
  group.name = 'basement-air'

  const color = new THREE.Color('#ffc98e')
  // Capped, so rays leaving through the top or bottom still find a far face.
  const hullGeometry = new THREE.CylinderGeometry(0.65, HAZE_HULL_RADIUS, HAZE_HULL_UP + HAZE_HULL_DOWN, 32, 1, false)
  hullGeometry.translate(0, (HAZE_HULL_UP - HAZE_HULL_DOWN) / 2, 0)
  const hazeMaterial = airMaterial({
    side: THREE.BackSide,
    uniforms: {
      color: { value: color.clone() },
      apex: { value: bulb.clone() },
      axis: { value: new THREE.Vector3(0, -1, 0) },
      coneTan: { value: HAZE_CONE_TAN },
      floorY: { value: AIR_FLOOR_Y },
      beam: { value: HAZE_BEAM_INTENSITY },
      glow: { value: HAZE_GLOW_INTENSITY },
      time: { value: 0 },
      steps: { value: HAZE_STEPS[0] },
      chord: { value: HAZE_HULL_RADIUS * 2 + HAZE_HULL_UP },
    },
    vertexShader: HAZE_VERTEX_WORLD,
    fragmentShader: HAZE_VOLUME_FRAGMENT,
  })
  const haze = new THREE.Mesh(hullGeometry, hazeMaterial)
  haze.name = 'basement-haze'
  haze.renderOrder = 5
  haze.matrixAutoUpdate = false
  haze.frustumCulled = false
  group.add(haze)

  // Motes, seeded inside the beam above the air floor.
  const positions = new Float32Array(DUST_MOTE_COUNT * 3)
  const phases = new Float32Array(DUST_MOTE_COUNT * 4)
  let seed = 0xd057a1
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 0x100000000
  }
  const span = bulb.y + 0.3 - AIR_FLOOR_Y
  for (let index = 0; index < DUST_MOTE_COUNT; index += 1) {
    const y = AIR_FLOOR_Y + random() * span
    const along = Math.max(0, bulb.y - y)
    const radius = Math.sqrt(random()) * (0.15 + along * HAZE_CONE_TAN) * 0.95
    const angle = random() * Math.PI * 2
    positions[index * 3] = bulb.x + Math.cos(angle) * radius
    positions[index * 3 + 1] = y
    positions[index * 3 + 2] = bulb.z + Math.sin(angle) * radius
    phases[index * 4] = random() * Math.PI * 2
    phases[index * 4 + 1] = (random() < 0.5 ? -1 : 1) * (0.008 + random() * 0.02)
    phases[index * 4 + 2] = 0.5 + random() * 1.3
    phases[index * 4 + 3] = random()
  }
  const moteGeometry = new THREE.BufferGeometry()
  moteGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  moteGeometry.setAttribute('phase', new THREE.BufferAttribute(phases, 4))
  const moteMaterial = airMaterial({
    uniforms: {
      color: { value: new THREE.Color('#ffe0b0') },
      // Softer flecks: any stronger (or over ~2 px) and they read as glitter, not dust.
      strength: { value: 0.7 },
      time: { value: 0 },
      apex: hazeMaterial.uniforms.apex!,
      axis: hazeMaterial.uniforms.axis!,
      coneTan: { value: HAZE_CONE_TAN * 1.05 },
      floorY: { value: AIR_FLOOR_Y },
      span: { value: span },
      pointScale: { value: 1 },
    },
    vertexShader: MOTE_VERTEX,
    fragmentShader: MOTE_FRAGMENT,
  })
  const motes = new THREE.Points(moteGeometry, moteMaterial)
  motes.name = 'basement-dust'
  motes.frustumCulled = false
  motes.renderOrder = 6
  group.add(motes)

  // Smoke: one quad per wisp, billboarded in the vertex shader.
  const quad = new THREE.PlaneGeometry(1, 1)
  const quadPositions = quad.getAttribute('position') as THREE.BufferAttribute
  const quadIndex = quad.getIndex()!
  const wispCount = SMOKE_WISPS.length
  const smokePositions = new Float32Array(wispCount * 4 * 3)
  const centers = new Float32Array(wispCount * 4 * 3)
  const shapes = new Float32Array(wispCount * 4 * 3)
  const indices: number[] = []
  SMOKE_WISPS.forEach(([x, y, z, width, height], wisp) => {
    for (let vertex = 0; vertex < 4; vertex += 1) {
      const offset = (wisp * 4 + vertex) * 3
      smokePositions[offset] = quadPositions.getX(vertex)
      smokePositions[offset + 1] = quadPositions.getY(vertex)
      centers.set([x, y, z], offset)
      shapes.set([width, height, wisp * 1.37 + 0.4], offset)
    }
    for (let index = 0; index < quadIndex.count; index += 1) indices.push(quadIndex.getX(index) + wisp * 4)
  })
  quad.dispose()
  const smokeGeometry = new THREE.BufferGeometry()
  smokeGeometry.setAttribute('position', new THREE.BufferAttribute(smokePositions, 3))
  smokeGeometry.setAttribute('center', new THREE.BufferAttribute(centers, 3))
  smokeGeometry.setAttribute('shape', new THREE.BufferAttribute(shapes, 3))
  smokeGeometry.setIndex(indices)
  const smokeMaterial = airMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      color: { value: new THREE.Color('#e8d6c0') },
      apex: hazeMaterial.uniforms.apex!,
      strength: { value: SMOKE_WISP_INTENSITY },
      time: { value: 0 },
      floorY: { value: AIR_FLOOR_Y },
    },
    vertexShader: SMOKE_VERTEX,
    fragmentShader: SMOKE_FRAGMENT,
  })
  const smoke = new THREE.Mesh(smokeGeometry, smokeMaterial)
  smoke.name = 'basement-smoke'
  smoke.frustumCulled = false
  smoke.renderOrder = 7
  group.add(smoke)

  scene.add(group)
  setBasementAirAnchor({ group, haze, motes, smoke, bulb, pivot }, bulb, pivot)
  return { group, haze, motes, smoke, bulb, pivot }
}

/** Re-anchors the air on the bulb the theme actually built (see findBulbRig). */
export function setBasementAirAnchor(air: BasementAir, bulb: THREE.Vector3, pivot: THREE.Vector3) {
  air.bulb.copy(bulb)
  air.pivot.copy(pivot)
  air.haze.matrix.makeTranslation(bulb.x, bulb.y, bulb.z)
  air.haze.updateMatrixWorld(true)
}

const swayQuaternion = new THREE.Quaternion()
const swayEuler = new THREE.Euler()
const swayMatrix = new THREE.Matrix4()
const swayStep = new THREE.Matrix4()
const swayVector = new THREE.Vector3()

/**
 * Rotation about the cord's ceiling pivot that moves the bulb by (x, z) world
 * units: T(pivot) * R * T(-pivot). Writes into `out` (no allocation).
 */
export function getCordSwayMatrix(pivot: THREE.Vector3, bulbY: number, x: number, z: number, out: THREE.Matrix4) {
  const length = Math.max(0.1, pivot.y - bulbY)
  swayEuler.set(-Math.asin(THREE.MathUtils.clamp(z / length, -0.2, 0.2)), 0, Math.asin(THREE.MathUtils.clamp(x / length, -0.2, 0.2)))
  swayQuaternion.setFromEuler(swayEuler)
  out.makeTranslation(pivot.x, pivot.y, pivot.z)
  out.multiply(swayStep.makeRotationFromQuaternion(swayQuaternion))
  return out.multiply(swayStep.makeTranslation(-pivot.x, -pivot.y, -pivot.z))
}

export interface BasementAirFrame {
  time: number
  /** Theme is the basement, not chill, and the tier allows it. */
  visible: boolean
  /** 0 = top tier (full march, smoke), 1 = cheap (half steps, no smoke). */
  quality: number
  reducedMotion: boolean
  /** Bulb sway offset (world units). */
  swayX: number
  swayZ: number
  /** Device pixels per CSS pixel times viewport height / 1080. */
  pointScale: number
  /** 0..1: winner / all-in swell. */
  boost: number
}

export function updateBasementAir(air: BasementAir, frame: BasementAirFrame) {
  air.group.visible = frame.visible
  if (!frame.visible) return
  const clock = frame.reducedMotion ? 0 : frame.time
  const haze = air.haze.material.uniforms
  haze.time!.value = clock
  haze.steps!.value = HAZE_STEPS[frame.quality >= 1 ? 1 : 0]
  haze.beam!.value = HAZE_BEAM_INTENSITY * (1 + frame.boost * 0.35) * (air.group.userData.airGain ?? 1)
  // The beam follows the swaying bulb: apex at the bulb, axis down the cord.
  const swayX = Number.isFinite(frame.swayX) ? frame.swayX : 0
  const swayZ = Number.isFinite(frame.swayZ) ? frame.swayZ : 0
  ;(haze.apex!.value as THREE.Vector3).set(air.bulb.x + swayX, air.bulb.y, air.bulb.z + swayZ)
  ;(haze.axis!.value as THREE.Vector3).copy(swayVector.set(air.bulb.x + swayX, air.bulb.y, air.bulb.z + swayZ).sub(air.pivot).normalize())
  getCordSwayMatrix(air.pivot, air.bulb.y, swayX, swayZ, swayMatrix)
  air.haze.matrix.makeTranslation(air.bulb.x, air.bulb.y, air.bulb.z).premultiply(swayMatrix)
  air.haze.updateMatrixWorld(true)
  const motes = air.motes.material.uniforms
  motes.time!.value = clock
  motes.pointScale!.value = Number.isFinite(frame.pointScale) ? THREE.MathUtils.clamp(frame.pointScale, 0.5, 3) : 1
  air.motes.geometry.setDrawRange(0, frame.quality >= 1 ? DUST_MOTE_COUNT >> 1 : DUST_MOTE_COUNT)
  air.smoke.visible = frame.quality < 1
  air.smoke.material.uniforms.time!.value = clock
}

export function disposeBasementAir(air: BasementAir) {
  air.group.removeFromParent()
  for (const object of [air.haze, air.motes, air.smoke]) {
    object.geometry.dispose()
    object.material.dispose()
  }
}

/** The bulb prop's parts, by the names themeProps gives them. */
export const BULB_PART_NAMES = ['theme-bulb-cord', 'theme-bulb-base', 'theme-bulb-filament', 'theme-bulb', 'theme-bulb-halo', 'theme-light-cone'] as const
/** Theme air the basement air replaces at the top tier. */
export const REPLACED_THEME_AIR = ['theme-light-cone', 'theme-dust'] as const

export interface BulbRig {
  root: THREE.Object3D
  parts: THREE.Object3D[]
  /** Each part's own matrix as the theme built (and froze) it. */
  baseMatrices: THREE.Matrix4[]
  replaced: THREE.Object3D[]
  bulb: THREE.Vector3
  pivot: THREE.Vector3
}

/**
 * Finds the bulb prop in a theme build by name (null when it has none). The
 * props are frozen (matrixAutoUpdate off, geometry baked in world space), so
 * sway is written straight into their matrices; see applyBulbSway.
 */
export function findBulbRig(root: THREE.Object3D | null | undefined): BulbRig | null {
  if (!root) return null
  const parts: THREE.Object3D[] = []
  const replaced: THREE.Object3D[] = []
  let glass: THREE.Mesh | null = null
  let cord: THREE.Mesh | null = null
  root.traverse(object => {
    if ((BULB_PART_NAMES as readonly string[]).includes(object.name)) parts.push(object)
    if ((REPLACED_THEME_AIR as readonly string[]).includes(object.name)) replaced.push(object)
    if (object.name === 'theme-bulb' && (object as THREE.Mesh).isMesh) glass = object as THREE.Mesh
    if (object.name === 'theme-bulb-cord' && (object as THREE.Mesh).isMesh) cord = object as THREE.Mesh
  })
  if (!glass) return null
  const glassMesh = glass as THREE.Mesh
  glassMesh.geometry.computeBoundingBox()
  const bulb = glassMesh.geometry.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(glassMesh.matrixWorld)
  let pivotY = BASEMENT_CORD_PIVOT_Y
  const cordMesh = cord as THREE.Mesh | null
  if (cordMesh) {
    cordMesh.geometry.computeBoundingBox()
    const top = cordMesh.geometry.boundingBox!.max.clone().applyMatrix4(cordMesh.matrixWorld)
    if (Number.isFinite(top.y) && top.y > bulb.y + 0.5) pivotY = top.y
  }
  return {
    root,
    parts,
    baseMatrices: parts.map(part => part.matrix.clone()),
    replaced,
    bulb,
    pivot: new THREE.Vector3(bulb.x, pivotY, bulb.z),
  }
}

/** Swings the bulb prop by (x, z) about its ceiling pivot (identity at 0, 0). */
export function applyBulbSway(rig: BulbRig, x: number, z: number) {
  getCordSwayMatrix(rig.pivot, rig.bulb.y, Number.isFinite(x) ? x : 0, Number.isFinite(z) ? z : 0, swayMatrix)
  for (let index = 0; index < rig.parts.length; index += 1) {
    const part = rig.parts[index]!
    part.matrix.multiplyMatrices(swayMatrix, rig.baseMatrices[index]!)
    if (part.parent) part.matrixWorld.multiplyMatrices(part.parent.matrixWorld, part.matrix)
    else part.matrixWorld.copy(part.matrix)
  }
}

/** Hides (or restores) the theme's own cone and dust where the basement air replaces them. */
export function setThemeAirReplaced(rig: BulbRig, replaced: boolean) {
  for (const object of rig.replaced) object.visible = !replaced
}

const CONFETTI_COUNT = 260
const CONFETTI_COLORS = ['#f2c766', '#ff7a3d', '#e2505c', '#39c795', '#7fd0ff', '#a98bff', '#fff8ea']

export interface Confetti {
  mesh: THREE.InstancedMesh
  velocities: Float32Array
  spins: Float32Array
  life: Float32Array
  positions: Float32Array
  rotations: Float32Array
  cursor: number
}

export function createConfetti(scene: THREE.Scene): Confetti {
  const geometry = new THREE.PlaneGeometry(0.07, 0.11)
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false })
  const mesh = new THREE.InstancedMesh(geometry, material, CONFETTI_COUNT)
  mesh.name = 'confetti'
  mesh.frustumCulled = false
  const color = new THREE.Color()
  for (let index = 0; index < CONFETTI_COUNT; index += 1) {
    mesh.setColorAt(index, color.set(CONFETTI_COLORS[index % CONFETTI_COLORS.length]!))
    mesh.setMatrixAt(index, new THREE.Matrix4().makeScale(0, 0, 0))
  }
  mesh.instanceColor!.needsUpdate = true
  // Nothing alive yet: no draw (every piece is scaled to nothing until a burst).
  mesh.visible = false
  scene.add(mesh)
  return {
    mesh,
    velocities: new Float32Array(CONFETTI_COUNT * 3),
    spins: new Float32Array(CONFETTI_COUNT * 3),
    life: new Float32Array(CONFETTI_COUNT),
    positions: new Float32Array(CONFETTI_COUNT * 3),
    rotations: new Float32Array(CONFETTI_COUNT * 3),
    cursor: 0,
  }
}

/** Fires `amount` pieces of confetti upward from `origin`. */
export function burstConfetti(confetti: Confetti, origin: THREE.Vector3, amount = 120) {
  confetti.mesh.visible = true
  for (let piece = 0; piece < amount; piece += 1) {
    const index = confetti.cursor
    confetti.cursor = (confetti.cursor + 1) % CONFETTI_COUNT
    const angle = Math.random() * Math.PI * 2
    const speed = 1.4 + Math.random() * 2.4
    confetti.positions.set([origin.x, origin.y, origin.z], index * 3)
    confetti.velocities.set([
      Math.cos(angle) * speed * 0.45,
      3.4 + Math.random() * 2.6,
      Math.sin(angle) * speed * 0.45,
    ], index * 3)
    confetti.spins.set([(Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14], index * 3)
    confetti.rotations.set([Math.random() * 6, Math.random() * 6, Math.random() * 6], index * 3)
    confetti.life[index] = 3.2 + Math.random() * 1.2
  }
}

/** Winds every live piece down within `seconds` (a new hand is being dealt). */
export function fadeOutConfetti(confetti: Confetti, seconds = 0.35) {
  for (let index = 0; index < CONFETTI_COUNT; index += 1) {
    if (confetti.life[index]! > seconds) confetti.life[index] = seconds
  }
}

const RAIL_SCALE = 1 + RAIL_WIDTH / TABLE_FELT_SEMI_AXIS_Z

/** Height paper settles at over the table (felt, then rail), or null past the rail. */
function getConfettiFloor(x: number, z: number): number | null {
  const e = (x / TABLE_FELT_SEMI_AXIS_X) ** 2 + (z / TABLE_FELT_SEMI_AXIS_Z) ** 2
  if (e < 1) return FELT_TOP_Y + 0.004
  if (e < RAIL_SCALE * RAIL_SCALE) return RAIL_PEAK_Y + 0.004
  return null
}

const confettiMatrix = new THREE.Matrix4()
const confettiQuaternion = new THREE.Quaternion()
const confettiEuler = new THREE.Euler()
const confettiPosition = new THREE.Vector3()
const confettiScale = new THREE.Vector3()

export function animateConfetti(confetti: Confetti, delta: number) {
  let any = false
  for (let index = 0; index < CONFETTI_COUNT; index += 1) {
    if (confetti.life[index]! <= 0) continue
    any = true
    confetti.life[index]! -= delta
    const v = index * 3
    // Paper drag: fast fall is damped so confetti flutters down.
    confetti.velocities[v + 1] = Math.max(-1.1, confetti.velocities[v + 1]! - 6.5 * delta)
    confetti.velocities[v]! *= 1 - 1.2 * delta
    confetti.velocities[v + 2]! *= 1 - 1.2 * delta
    for (let axis = 0; axis < 3; axis += 1) {
      confetti.positions[v + axis]! += confetti.velocities[v + axis]! * delta
      confetti.rotations[v + axis]! += confetti.spins[v + axis]! * delta
    }
    // Paper lands and lies flat on the felt or rail instead of sinking
    // through the table.
    const floor = getConfettiFloor(confetti.positions[v]!, confetti.positions[v + 2]!)
    if (floor !== null && confetti.velocities[v + 1]! < 0 && confetti.positions[v + 1]! <= floor) {
      confetti.positions[v + 1] = floor
      confetti.velocities.fill(0, v, v + 3)
      confetti.spins.fill(0, v, v + 3)
      confetti.rotations[v] = -Math.PI / 2
      confetti.rotations[v + 2] = 0
      // Resting pieces fade out a little sooner.
      confetti.life[index] = Math.min(confetti.life[index]!, 1.4)
    }
    const alive = Math.min(1, confetti.life[index]! / 0.6)
    confettiPosition.set(confetti.positions[v]!, confetti.positions[v + 1]!, confetti.positions[v + 2]!)
    confettiQuaternion.setFromEuler(confettiEuler.set(confetti.rotations[v]!, confetti.rotations[v + 1]!, confetti.rotations[v + 2]!))
    confettiScale.setScalar(alive)
    confetti.mesh.setMatrixAt(index, confettiMatrix.compose(confettiPosition, confettiQuaternion, confettiScale))
  }
  if (any) confetti.mesh.instanceMatrix.needsUpdate = true
  // Every piece gone (they end scaled to nothing): skip the 260-instance draw until the next burst.
  confetti.mesh.visible = any
}

export function disposeConfetti(confetti: Confetti) {
  confetti.mesh.removeFromParent()
  confetti.mesh.geometry.dispose()
  ;(confetti.mesh.material as THREE.Material).dispose()
  confetti.mesh.dispose()
}

export interface Shockwave {
  mesh: THREE.Mesh
  material: THREE.MeshBasicMaterial
  startedAt: number
}

export function createShockwave(scene: THREE.Scene): Shockwave {
  const material = new THREE.MeshBasicMaterial({
    color: '#ffb36b',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  })
  const mesh = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 72), material)
  mesh.rotation.x = -Math.PI / 2
  mesh.visible = false
  mesh.name = 'all-in-shockwave'
  scene.add(mesh)
  return { mesh, material, startedAt: Number.NEGATIVE_INFINITY }
}

export function triggerShockwave(wave: Shockwave, position: THREE.Vector3, time: number) {
  wave.mesh.position.copy(position)
  wave.startedAt = time
}

export function animateShockwave(wave: Shockwave, time: number) {
  const progress = (time - wave.startedAt) / 0.9
  wave.mesh.visible = progress >= 0 && progress < 1
  if (!wave.mesh.visible) return
  const eased = 1 - Math.pow(1 - progress, 3)
  wave.mesh.scale.setScalar(0.2 + eased * 2.1)
  // A crisp thin ring that fades fast, rather than a thick smeared band.
  wave.material.opacity = Math.pow(1 - progress, 1.6) * 0.55
}

export function disposeShockwave(wave: Shockwave) {
  wave.mesh.removeFromParent()
  wave.mesh.geometry.dispose()
  wave.material.dispose()
}
