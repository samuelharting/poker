import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {
  TABLE_SEAT_POSITIONS,
  TABLE_FELT_SEMI_AXIS_X,
  TABLE_FELT_SEMI_AXIS_Z,
  TABLE_WAGER_SEMI_AXIS_X,
  TABLE_WAGER_SEMI_AXIS_Z,
} from './tableWagerLayout'
import {
  getFeltTexture,
  getBrushedMetalTexture,
  getBrushedMetalNormalTexture,
  getFeltFibreDataTexture,
  getFeltFibreNormalTexture,
  getFeltNapTexture,
  getRailLeatherMaps,
  getTableWoodMaps,
  getTuftedLeatherMaps,
  type FeltLayout,
} from './sceneTextures'
import { createTableBase, getPlaceholderOcclusionMap } from './tableStructure'

/**
 * Strength of the felt's cloth detail (ink in the wool, mottling, wear, grain under the lamp).
 * 1 = on. A shared uniform so a dev A/B can flip it live without a recompile.
 */
const FELT_CRAFT = { value: 1 }
/** 1 = board slot guides printed in the felt (0 for an A/B against the old flat frames). */
const FELT_GUIDES = { value: 1 }

/** Top of the felt surface. Chips, wagers and board cards rest on this plane. */
export const FELT_TOP_Y = 0.4
export const RAIL_WIDTH = 0.66
export const RAIL_PEAK_Y = FELT_TOP_Y + 0.26

export const BOARD_CARD_WIDTH = 0.6
export const BOARD_CARD_DEPTH = BOARD_CARD_WIDTH * (88 / 63)
export const BOARD_CARD_GAP = 0.05
/**
 * Radians the board cards are raised from flat. They lie on the felt, far edge up about 26 degrees toward
 * the seated player: low enough that the far seats' cards, chips and peek badges show over their tops
 * (they used to stand at 50 degrees and wall those off), steep enough that the index still reads.
 */
export const BOARD_CARD_TILT = 0.45
/** The little stand each board card is seated in (depth along Z, height above the felt). */
export const BOARD_STAND_DEPTH = 0.15
export const BOARD_STAND_HEIGHT = 0.07
/** Felt area a propped card really covers: its slanted footprint plus the stand lip. */
export const BOARD_CARD_FOOTPRINT_DEPTH = BOARD_CARD_DEPTH * Math.cos(BOARD_CARD_TILT)
export const BOARD_Z = 0
export const BOARD_XS = [-2, -1, 0, 1, 2].map(index => index * (BOARD_CARD_WIDTH + BOARD_CARD_GAP))

export const FELT_LAYOUT: FeltLayout = {
  semiX: TABLE_FELT_SEMI_AXIS_X,
  semiZ: TABLE_FELT_SEMI_AXIS_Z,
  lineX: TABLE_WAGER_SEMI_AXIS_X * 1.02,
  lineZ: TABLE_WAGER_SEMI_AXIS_Z * 1.02,
  boardXs: BOARD_XS,
  boardZ: BOARD_Z,
  cardWidth: BOARD_CARD_WIDTH,
  cardDepth: BOARD_CARD_FOOTPRINT_DEPTH,
}

type Profile = ReadonlyArray<readonly [number, number]>

/**
 * The felt-edge point facing a seat and the rail's outward normal there, in
 * world XZ. Seats use it to rest hands on the rail and place hole cards.
 */
export function getFeltEdgeToward(seatX: number, seatZ: number) {
  const angle = Math.atan2(seatZ / TABLE_FELT_SEMI_AXIS_Z, seatX / TABLE_FELT_SEMI_AXIS_X)
  const edge = new THREE.Vector2(
    Math.cos(angle) * TABLE_FELT_SEMI_AXIS_X,
    Math.sin(angle) * TABLE_FELT_SEMI_AXIS_Z
  )
  const normal = new THREE.Vector2(
    Math.cos(angle) / TABLE_FELT_SEMI_AXIS_X,
    Math.sin(angle) / TABLE_FELT_SEMI_AXIS_Z
  ).normalize()
  return { edge, normal }
}

interface SweepOptions {
  segments?: number
  /** Join the last profile point back to the first (beads, closed mouldings). */
  closeProfile?: boolean
  /** World length of one texture tile around the table (snapped so the wrap closes without a seam). */
  uTile?: number
  /** World length of one texture tile along the profile; left out, V runs 0..1 over the whole profile. */
  vTile?: number
}

/**
 * Sweeps a 2D cross-section around the felt ellipse. Profile points are
 * (outward offset from the felt edge, height). Normals come from the mesh so
 * the padded rail shades as one smooth cushion. U follows the perimeter and V
 * the profile's arc length, so textures keep their proportions on every part.
 */
function sweepAroundEllipse(profile: Profile, options: SweepOptions = {}) {
  const { segments = 192, closeProfile = false, uTile = 1.6, vTile } = options
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const columns = profile.length
  let perimeter = 0
  let previous: THREE.Vector2 | null = null
  const perimeterAt: number[] = []

  for (let segment = 0; segment <= segments; segment += 1) {
    const t = (segment / segments) * Math.PI * 2
    const x = Math.cos(t) * TABLE_FELT_SEMI_AXIS_X
    const z = Math.sin(t) * TABLE_FELT_SEMI_AXIS_Z
    const point = new THREE.Vector2(x, z)
    if (previous) perimeter += point.distanceTo(previous)
    previous = point
    perimeterAt.push(perimeter)
  }
  // A whole number of tiles around the table: the pattern meets itself cleanly.
  const uScale = Math.max(1, Math.round(perimeter / uTile)) / perimeter

  const arcAt: number[] = [0]
  for (let column = 1; column < columns; column += 1) {
    const [offset, height] = profile[column]!
    const [previousOffset, previousHeight] = profile[column - 1]!
    arcAt.push(arcAt[column - 1]! + Math.hypot(offset - previousOffset, height - previousHeight))
  }
  const vScale = 1 / (vTile ?? (arcAt[columns - 1] || 1))

  for (let segment = 0; segment <= segments; segment += 1) {
    const t = (segment / segments) * Math.PI * 2
    const x = Math.cos(t) * TABLE_FELT_SEMI_AXIS_X
    const z = Math.sin(t) * TABLE_FELT_SEMI_AXIS_Z
    const normal = new THREE.Vector2(
      Math.cos(t) / TABLE_FELT_SEMI_AXIS_X,
      Math.sin(t) / TABLE_FELT_SEMI_AXIS_Z
    ).normalize()
    profile.forEach(([offset, height], column) => {
      positions.push(x + normal.x * offset, height, z + normal.y * offset)
      uvs.push(perimeterAt[segment]! * uScale, arcAt[column]! * vScale)
    })
  }

  const rows = closeProfile ? columns : columns - 1
  for (let segment = 0; segment < segments; segment += 1) {
    for (let column = 0; column < rows; column += 1) {
      const nextColumn = (column + 1) % columns
      const a = segment * columns + column
      const b = (segment + 1) * columns + column
      const c = (segment + 1) * columns + nextColumn
      const d = segment * columns + nextColumn
      indices.push(a, b, d, b, c, d)
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/**
 * Bevels a profile: every inner corner is cut back by `radius` and replaced
 * with a short arc, so mouldings catch a highlight along their edges instead
 * of shading as one soft blob (the sweep smooths normals across the profile).
 */
function roundCorners(points: Profile, radius: number, steps = 4): Profile {
  const out: Array<readonly [number, number]> = [points[0]!]
  for (let index = 1; index < points.length - 1; index += 1) {
    const [px, py] = points[index - 1]!
    const [cx, cy] = points[index]!
    const [nx, ny] = points[index + 1]!
    const inLength = Math.hypot(cx - px, cy - py)
    const outLength = Math.hypot(nx - cx, ny - cy)
    const cut = Math.min(radius, inLength * 0.45, outLength * 0.45)
    if (cut < 1e-4) {
      out.push([cx, cy])
      continue
    }
    const ax = cx - ((cx - px) / inLength) * cut
    const ay = cy - ((cy - py) / inLength) * cut
    const bx = cx + ((nx - cx) / outLength) * cut
    const by = cy + ((ny - cy) / outLength) * cut
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps
      const k = 1 - t
      out.push([k * k * ax + 2 * k * t * cx + t * t * bx, k * k * ay + 2 * k * t * cy + t * t * by])
    }
  }
  out.push(points[points.length - 1]!)
  return out
}

/** Inner edge of the cushion roll: it overhangs the trim at the felt. */
const RAIL_INNER = 0.05
/** Widest point of the roll; below it the hide tucks under on both sides. */
const RAIL_EQUATOR_Y = FELT_TOP_Y + 0.07
/** Superellipse exponent of the crown: above 2 the shoulders fill out like real padding. */
const RAIL_FULLNESS = 2.6

/** Crown height (0..1) across the roll, u from the inner edge (0) to the outer (1). */
function railCrownHeight(u: number, crown: number) {
  // Slightly asymmetric: a fuller outer shoulder where players rest arms.
  return RAIL_EQUATOR_Y + crown * (RAIL_PEAK_Y - RAIL_EQUATOR_Y) * (0.94 + 0.06 * u)
}

/**
 * Padded rail cross-section: a full, rounded roll that tucks under itself at
 * the felt (leaving a shadowed crevice over the trim) and again above the wood.
 */
function railCushionProfile(): Profile {
  const points: Array<readonly [number, number]> = []
  const power = 2 / RAIL_FULLNESS
  const tuckOffset = 0.115
  const tuckY = FELT_TOP_Y + 0.012
  for (let step = 0; step < 6; step += 1) {
    const s = (step / 6) * (Math.PI / 2)
    points.push([
      tuckOffset - (tuckOffset - RAIL_INNER) * Math.sin(s),
      tuckY + (RAIL_EQUATOR_Y - tuckY) * (1 - Math.cos(s)),
    ])
  }
  const steps = 34
  for (let step = 0; step <= steps; step += 1) {
    const angle = Math.PI - (step / steps) * Math.PI
    const cos = Math.cos(angle)
    const u = (Math.sign(cos) * Math.abs(cos) ** power + 1) / 2
    const crown = Math.max(0, Math.sin(angle)) ** power
    points.push([RAIL_INNER + u * (RAIL_WIDTH - RAIL_INNER), railCrownHeight(u, crown)])
  }
  const underY = FELT_TOP_Y - 0.005
  for (let step = 1; step <= 6; step += 1) {
    const s = (step / 6) * (Math.PI / 2)
    points.push([
      RAIL_WIDTH - 0.04 * (1 - Math.cos(s)),
      RAIL_EQUATOR_Y - (RAIL_EQUATOR_Y - underY) * Math.sin(s),
    ])
  }
  points.push([RAIL_WIDTH - 0.06, FELT_TOP_Y - 0.03])
  return points
}

/** Height of the cushion at a given outward offset (mirrors railCushionProfile). */
function railHeightAt(offset: number) {
  const u = THREE.MathUtils.clamp((offset - RAIL_INNER) / (RAIL_WIDTH - RAIL_INNER), 0, 1)
  const crown = (1 - Math.abs(2 * u - 1) ** RAIL_FULLNESS) ** (1 / RAIL_FULLNESS)
  return railCrownHeight(u, crown)
}

const CUP_OFFSET = RAIL_WIDTH * 0.55
const CUP_HOLE_RADIUS = 0.116

/** Drink-well centres (table-local XZ): one in each gap between neighbouring seats. */
function cupHolderSpots() {
  const angles = Object.values(TABLE_SEAT_POSITIONS)
    .map(([x, , z]) => Math.atan2(z / TABLE_FELT_SEMI_AXIS_Z, x / TABLE_FELT_SEMI_AXIS_X))
    .sort((a, b) => a - b)
  return angles.map((angle, index) => {
    const next = index === angles.length - 1 ? angles[0]! + Math.PI * 2 : angles[index + 1]!
    const t = (angle + next) / 2
    const normal = new THREE.Vector2(Math.cos(t) / TABLE_FELT_SEMI_AXIS_X, Math.sin(t) / TABLE_FELT_SEMI_AXIS_Z).normalize()
    return {
      x: Math.cos(t) * TABLE_FELT_SEMI_AXIS_X + normal.x * CUP_OFFSET,
      z: Math.sin(t) * TABLE_FELT_SEMI_AXIS_Z + normal.y * CUP_OFFSET,
    }
  })
}

/**
 * Drop-in cup holders: a bevelled, brushed-metal flange sitting on the hide and
 * a real dark cup sunk into the cushion (the rail shader cuts the matching hole).
 */
function addCupHolders(group: THREE.Group, brassMaterial: THREE.Material, spots: ReadonlyArray<{ x: number; z: number }>) {
  const top = railHeightAt(CUP_OFFSET)
  const lathe = (points: ReadonlyArray<readonly [number, number]>, segments: number) =>
    new THREE.LatheGeometry(points.map(([radius, y]) => new THREE.Vector2(radius, y)), segments)
  const rims: THREE.BufferGeometry[] = []
  const walls: THREE.BufferGeometry[] = []
  const floors: THREE.BufferGeometry[] = []
  const cupDepth = 0.125
  for (const { x, z } of spots) {
    // Flange: a skirt down into the padding (the cushion falls away across the
    // rail), a rolled outer edge, a flat land and a rounded lip into the cup.
    rims.push(lathe([
      [0.15, -0.026], [0.156, -0.008], [0.1545, 0.003], [0.148, 0.0095], [0.124, 0.011],
      [0.116, 0.008], [0.1115, 0.001], [0.11, -0.03],
    ], 44).translate(x, top, z))
    walls.push(lathe([[0.11, -0.03], [0.106, -cupDepth]], 36).translate(x, top, z))
    floors.push(new THREE.CircleGeometry(0.106, 36).rotateX(-Math.PI / 2).translate(x, top - cupDepth, z))
  }
  const add = (parts: THREE.BufferGeometry[], material: THREE.Material, name: string) => {
    const merged = mergeGeometries(parts, false)
    parts.forEach(part => part.dispose())
    if (!merged) return
    const mesh = new THREE.Mesh(merged, material)
    mesh.name = name
    mesh.receiveShadow = true
    group.add(mesh)
  }
  add(rims, brassMaterial, 'cup-holder-rims')
  // Dark anodised cup wall: lit, so the far side of the cup catches a little light.
  add(walls, new THREE.MeshStandardMaterial({
    color: '#1d1712',
    roughness: 0.58,
    metalness: 0.45,
    envMapIntensity: 0.2,
  }), 'cup-holder-wells')
  // Unlit near-black floor: a lit disc picked up the blue room fill and read as a blue button.
  add(floors, new THREE.MeshBasicMaterial({ color: '#070403' }), 'cup-holder-floors')
}

export interface TableArt {
  group: THREE.Group
  feltMaterial: THREE.MeshStandardMaterial
  brassMaterial: THREE.MeshStandardMaterial
}

export function createStylizedTable(): TableArt {
  const group = new THREE.Group()
  group.name = 'stylized-poker-table'

  const feltShape = new THREE.Shape()
  feltShape.absellipse(0, 0, TABLE_FELT_SEMI_AXIS_X, TABLE_FELT_SEMI_AXIS_Z, 0, Math.PI * 2, false, 0)
  const feltGeometry = new THREE.ShapeGeometry(feltShape, 96)
  feltGeometry.rotateX(-Math.PI / 2)
  // ShapeGeometry lies in XY; after rotation shape-Y becomes world -Z. Rebuild
  // UVs from world positions so the printed layout lines up with world space.
  const feltPositions = feltGeometry.getAttribute('position')
  const feltUvs = new Float32Array(feltPositions.count * 2)
  for (let index = 0; index < feltPositions.count; index += 1) {
    const x = feltPositions.getX(index)
    const z = feltPositions.getZ(index)
    feltUvs[index * 2] = (x + TABLE_FELT_SEMI_AXIS_X) / (TABLE_FELT_SEMI_AXIS_X * 2)
    feltUvs[index * 2 + 1] = 1 - (z + TABLE_FELT_SEMI_AXIS_Z) / (TABLE_FELT_SEMI_AXIS_Z * 2)
  }
  feltGeometry.setAttribute('uv', new THREE.BufferAttribute(feltUvs, 2))
  feltGeometry.translate(0, FELT_TOP_Y, 0)

  const feltTexture = getFeltTexture(FELT_LAYOUT)
  feltTexture.flipY = true
  // Wool fibre as a tiled normal + roughness pair. One tile spans about 2.4
  // world units, so single fibres are a few pixels long from the seat and melt
  // into a soft grain across the table (the old weave was under a pixel: flat).
  const feltTile = 2.4
  const feltFibreNormal = getFeltFibreNormalTexture()
  const feltFibreData = getFeltFibreDataTexture()
  for (const texture of [feltFibreNormal, feltFibreData]) {
    texture.repeat.set((TABLE_FELT_SEMI_AXIS_X * 2) / feltTile, (TABLE_FELT_SEMI_AXIS_Z * 2) / feltTile)
    texture.updateMatrix()
  }
  // The felt shader also reads the nap map tiled and rotated (mottling), so it must wrap (mirrored: the map is not tileable, and a hard seam would show through the wear mask).
  const feltNap = getFeltNapTexture()
  feltNap.wrapS = THREE.MirroredRepeatWrapping
  feltNap.wrapT = THREE.MirroredRepeatWrapping
  const feltMaterial = new THREE.MeshPhysicalMaterial({
    map: feltTexture,
    color: '#b4b4b4',
    normalMap: feltFibreNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: feltFibreData,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.35,
    // The fuzzy grazing-angle glow of napped cloth. The nap map breaks it into
    // brushed patches; the shader tints it with the cloth's own colour.
    sheen: 1,
    sheenColor: new THREE.Color('#a9b3ad'),
    sheenRoughness: 0.55,
    sheenColorMap: feltNap,
  })
  // Board slot guides, printed in the cloth: a rounded-rect line per slot, lit by
  // the lamp and broken by the fibre like the rest of the print (the old flat
  // unlit 3D frames read as a UI overlay). Same size as those frames.
  const slotPitch = BOARD_CARD_WIDTH + BOARD_CARD_GAP
  const slotHalf = `vec2(${(BOARD_CARD_WIDTH * 0.52 + 0.006).toFixed(4)}, ${(BOARD_CARD_DEPTH * 0.52 + 0.006).toFixed(4)})`
  feltMaterial.onBeforeCompile = shader => {
    shader.uniforms.uFeltCraft = FELT_CRAFT
    shader.uniforms.uFeltGuides = FELT_GUIDES
    shader.vertexShader = `varying vec2 vFeltPos;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n  vFeltPos = position.xz;'
    )
    shader.fragmentShader = /* glsl */ `uniform float uFeltCraft;
      uniform float uFeltGuides;
      varying vec2 vFeltPos;
      ${shader.fragmentShader}`
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
      float feltFibre = 0.5;
      float feltWear = 0.0;
      #ifdef USE_ROUGHNESSMAP
        // Fibre shade from the data map's blue channel (mean 0.5): it runs
        // through cloth and print alike, so the print reads as ink in the wool.
        feltFibre = texelRoughness.b;
        diffuseColor.rgb *= 0.9 + 0.2 * feltFibre;
      #endif
      #ifdef USE_MAP
      {
        // Ink in the wool, not a decal on it: the print is whatever stands out
        // from a heavily blurred read of the same map (the bare cloth there).
        // It only takes on the raised fibres, so thin lines, the crest and the
        // lettering break up a little and the cloth shows through the valleys.
        // (A uniform branch: off, it skips the extra reads too, for a fair A/B.)
        if (uFeltCraft > 0.0) {
          vec3 feltCloth = textureLod(map, vMapUv, 5.0).rgb;
          float feltInk = smoothstep(0.03, 0.15, distance(sampledDiffuseColor.rgb, feltCloth));
          float feltInkHold = smoothstep(0.22, 0.68, feltFibre);
          float feltInkLoss = feltInk * (1.0 - feltInkHold) * 0.8 * uFeltCraft;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * feltCloth / max(sampledDiffuseColor.rgb, vec3(0.004)), feltInkLoss);
          // Printed ink sits flatter and a touch duller than the dyed pile around it.
          diffuseColor.rgb *= 1.0 - 0.08 * feltInk * uFeltCraft;
        }

        if (uFeltGuides > 0.0) {
          // Nearest of the five slots, then a rounded-rect distance to its frame.
          float slotIndex = clamp(floor(vFeltPos.x / ${slotPitch.toFixed(4)} + 0.5), -2.0, 2.0);
          vec2 slotP = abs(vec2(vFeltPos.x - slotIndex * ${slotPitch.toFixed(4)}, vFeltPos.y - ${BOARD_Z.toFixed(4)}));
          vec2 slotK = slotP - ${slotHalf} + 0.05;
          float slotD = abs(length(max(slotK, 0.0)) + min(max(slotK.x, slotK.y), 0.0) - 0.05);
          // A screen-aware edge: crisp up close, never thinner than a pixel far off (no crawl).
          float slotAa = max(fwidth(slotD), 1e-4);
          float slotLine = 1.0 - smoothstep(0.0055 - slotAa, 0.0055 + slotAa, slotD);
          // The ink only takes on the raised fibres; it soaks a faint halo into the pile.
          float slotHold = 0.45 + 0.55 * smoothstep(0.2, 0.7, feltFibre);
          float slotHalo = (1.0 - smoothstep(0.0, 0.03, slotD)) * 0.18;
          float slotInk = (slotLine * slotHold + slotHalo * (1.0 - slotLine)) * uFeltGuides;
          // Worn cream-gold, the same ink as the betting line, in the cloth's own light.
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.37, 0.22), 0.5 * slotInk);
        }

        // Contact shadow where the cushion roll overhangs the cloth.
        float feltEdge = length((vMapUv - 0.5) * 2.0);
        float feltTuck = smoothstep(0.9, 1.0, feltEdge);
        diffuseColor.rgb *= 1.0 - 0.5 * feltTuck * feltTuck;
        // A pool under the lamp: the cloth falls off toward the rail (an even green reads as a flat decal).
        diffuseColor.rgb *= 1.0 - 0.3 * smoothstep(0.35, 0.97, feltEdge);

        #ifdef USE_SHEEN_COLORMAP
        if (uFeltCraft > 0.0) {
          // Mottling a few hand-widths across: the nap map again, rotated and
          // three times smaller, so it never lines up with the sheen patches.
          vec2 feltMottleUv = mat2(0.8, -0.6, 0.6, 0.8) * (vMapUv - 0.5) * vec2(3.1, 1.95) + 0.37;
          // The map is sRGB: its flat grey decodes to about 0.36.
          float feltMottle = texture2D(sheenColorMap, feltMottleUv).g - 0.36;
          diffuseColor.rgb *= 1.0 + 0.9 * feltMottle * uFeltCraft;
          // Wear: the band in front of every seat where forearms, chips and
          // cards slide is flattened and a little paler, in uneven patches.
          float feltBand = smoothstep(0.5, 0.7, feltEdge) * (1.0 - smoothstep(0.84, 0.93, feltEdge));
          feltWear = feltBand * smoothstep(-0.01, 0.045, feltMottle) * uFeltCraft;
          vec3 feltGrey = vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
          diffuseColor.rgb = mix(diffuseColor.rgb, feltGrey, 0.14 * feltWear) * (1.0 + 0.07 * feltWear);
        }
        #endif
      }
      #endif`
      )
      .replace(
        '#include <lights_physical_fragment>',
        /* glsl */ `#include <lights_physical_fragment>
      #ifdef USE_SHEEN
      {
        float feltPeak = max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 1e-3));
        material.sheenColor *= mix(vec3(1.0), diffuseColor.rgb / feltPeak, 0.65);
        // Flattened pile catches less of the grazing fuzz.
        material.sheenColor *= 1.0 - 0.35 * feltWear;
      }
      #endif`
      )
      // The key spot sits right over the felt: compress the lit result above a knee
      // (scaling all channels together) so bright cloth stays emerald and never
      // washes out to mint, exactly like the card and chip clamps.
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
        float feltLuma = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
        const float feltKnee = 0.27;
        float over = max(feltLuma - feltKnee, 0.0);
        float compressed = min(feltLuma, feltKnee) + over / (1.0 + over * 3.2);
        vec3 squeezed = outgoingLight * (compressed / max(feltLuma, 1e-4));
        // Ease the hue toward the albedo only as the light climbs past the knee
        // (a hard switch here draws visible contour lines across the cloth).
        squeezed = mix(squeezed, diffuseColor.rgb * compressed * 1.9, 0.5 * smoothstep(0.0, 0.25, over));
        // The knee flattens the fibre shade exactly where the lamp is brightest:
        // give the pile its tooth back on the compressed result.
        squeezed *= 1.0 + 0.1 * (feltFibre - 0.5) * smoothstep(0.0, 0.2, over) * uFeltCraft;
        outgoingLight = squeezed;
      }
      #include <opaque_fragment>`
      )
  }
  feltMaterial.customProgramCacheKey = () => 'poker-felt-wool-v6'
  feltMaterial.userData.feltCraft = FELT_CRAFT
  feltMaterial.userData.feltGuides = FELT_GUIDES
  const felt = new THREE.Mesh(feltGeometry, feltMaterial)
  felt.name = 'printed-felt'
  felt.receiveShadow = true
  group.add(felt)

  // Padded hide: a neutral grain albedo dyed by the material colour (so each
  // theme's rail colour is the leather colour), pebble grain and puckered
  // stitching in the normal map, polished wear in the roughness map.
  const cupSpots = cupHolderSpots()
  const hide = getRailLeatherMaps()
  const railMaterial = new THREE.MeshPhysicalMaterial({
    color: '#8a3830',
    map: hide.map,
    normalMap: hide.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: hide.roughnessMap,
    // The roughness map averages ~0.91: effective roughness lands near 0.47.
    roughness: 0.52,
    metalness: 0,
    envMapIntensity: 1.05,
    // A waxed top coat: a highlight riding over the grain. It takes the hide's
    // wear map (polished crest, dull creases) and a softened copy of its grain,
    // so the coat's reflection breaks up like real leather, not a plastic band.
    clearcoat: 0.05,
    clearcoatRoughness: 0.5,
    clearcoatRoughnessMap: hide.roughnessMap,
    clearcoatNormalMap: hide.normalMap,
    clearcoatNormalScale: new THREE.Vector2(0.5, 0.5),
  })
  // Cut the cup-holder mouths out of the cushion and shade the hide pressed
  // down around each flange. Positions are table-local (the rail never moves
  // inside the table group), baked in as constants: no uniforms to keep in step.
  const cupList = cupSpots.map(({ x, z }) => `vec2(${x.toFixed(4)}, ${z.toFixed(4)})`).join(', ')
  railMaterial.onBeforeCompile = shader => {
    shader.vertexShader = `varying vec3 vRailPosition;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n  vRailPosition = position;'
    )
    shader.fragmentShader = /* glsl */ `varying vec3 vRailPosition;
      const vec2 RAIL_CUPS[${cupSpots.length}] = vec2[${cupSpots.length}](${cupList});
      float railCupDistance() {
        float nearest = 1e3;
        for (int cup = 0; cup < ${cupSpots.length}; cup++) nearest = min(nearest, distance(vRailPosition.xz, RAIL_CUPS[cup]));
        return nearest;
      }
      ${shader.fragmentShader}`
      .replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `#include <clipping_planes_fragment>
      float railCup = railCupDistance();
      if (railCup < ${CUP_HOLE_RADIUS.toFixed(4)} && vRailPosition.y > ${(RAIL_EQUATOR_Y + 0.04).toFixed(4)}) discard;`
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
      diffuseColor.rgb *= 1.0 - 0.42 * (1.0 - smoothstep(0.15, 0.215, railCup));
      // Years of forearms: along the crown the dye is rubbed paler and the grain polished
      // flat, more in front of some seats than others; the dye is uneven the whole way
      // round. Driven by the angle, so it never shows the hide map's 2.2-unit repeat.
      float railAngle = atan(vRailPosition.z / ${TABLE_FELT_SEMI_AXIS_Z.toFixed(3)}, vRailPosition.x / ${TABLE_FELT_SEMI_AXIS_X.toFixed(3)});
      float railPatch = 0.5 + 0.22 * sin(railAngle * 5.0 + 0.9) + 0.17 * sin(railAngle * 13.0 + 2.2) + 0.13 * sin(railAngle * 29.0 + vMapUv.y * 9.0);
      float railCrown = exp(-pow((vMapUv.y - 0.46) / 0.2, 2.0));
      float railWear = clamp(railCrown * smoothstep(0.2, 0.95, railPatch), 0.0, 1.0);
      diffuseColor.rgb *= 0.86 + 0.2 * railPatch;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.3, 1.26, 1.2) + vec3(0.012, 0.009, 0.006), 0.75 * railWear);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
      normal = normalize(mix(normal, nonPerturbedNormal, 0.5 * railWear));`
      )
      // Soft cap on the waxed coat's direct highlights: point and spot lights
      // (front fill, rims) left hot white dots on the polished crest.
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
      #ifdef USE_CLEARCOAT
        clearcoatSpecularDirect /= 1.0 + max(max(clearcoatSpecularDirect.r, clearcoatSpecularDirect.g), clearcoatSpecularDirect.b) * 0.8;
      #endif`
      )
  }
  railMaterial.customProgramCacheKey = () => `poker-rail-cups-v3-${cupList}`
  const rail = new THREE.Mesh(
    sweepAroundEllipse(railCushionProfile(), { segments: 192, uTile: 2.2 }),
    railMaterial
  )
  rail.name = 'padded-leather-rail'
  rail.castShadow = true
  rail.receiveShadow = true
  group.add(rail)

  // Brushed, slightly aged brass: a polished finish turned the key spot into
  // one blown white streak along the inner rail. The brushing is real relief
  // (normal map) plus anisotropy, so highlights smear across the scratches.
  const brushed = getBrushedMetalTexture()
  const brassMaterial = new THREE.MeshPhysicalMaterial({
    color: '#c99a4c',
    // The roughness map averages ~0.58, so the base value is high: effective
    // roughness lands near the old 0.5 with fine streaks, instead of a mirror.
    roughness: 0.9,
    metalness: 0.9,
    envMapIntensity: 0.55,
    roughnessMap: brushed,
    normalMap: getBrushedMetalNormalTexture(),
    normalScale: new THREE.Vector2(0.35, 0.35),
    anisotropy: 0.5,
    // Scratches run along U, so the rough direction is across them (V).
    anisotropyRotation: Math.PI / 2,
  })
  // A slim bevelled trim bead where the cloth is stapled under the rail.
  const inlay = new THREE.Mesh(
    sweepAroundEllipse(roundCorners([
      [-0.02, FELT_TOP_Y + 0.002],
      [-0.012, FELT_TOP_Y + 0.02],
      [0.0, FELT_TOP_Y + 0.028],
      [0.028, FELT_TOP_Y + 0.028],
      [0.036, FELT_TOP_Y + 0.012],
    ], 0.008, 3)),
    brassMaterial
  )
  inlay.name = 'brass-felt-inlay'
  inlay.receiveShadow = true
  group.add(inlay)

  addCupHolders(group, brassMaterial, cupSpots)
  // The bead and the cup-holder flanges share the brass: one draw (same pixels).
  // The merged mesh keeps the bead's name, which the theme layer looks up.
  const rims = group.getObjectByName('cup-holder-rims') as THREE.Mesh | undefined
  if (rims) {
    const merged = mergeGeometries([inlay.geometry, rims.geometry], false)
    if (merged) {
      inlay.geometry.dispose()
      rims.geometry.dispose()
      inlay.geometry = merged
      rims.removeFromParent()
    }
  }

  // Shadow gaps: the dark floor of the crevice under the cushion roll at the
  // felt, and the recessed reveal between the hide and the wood cap. Matte
  // near-black, so both joints read as depth whatever the lighting does.
  const gapParts = [
    sweepAroundEllipse([
      [0.03, FELT_TOP_Y + 0.016],
      [0.04, FELT_TOP_Y + 0.01],
      [0.125, FELT_TOP_Y + 0.01],
    ]),
    sweepAroundEllipse([
      [RAIL_WIDTH - 0.047, FELT_TOP_Y],
      [RAIL_WIDTH - 0.04, FELT_TOP_Y - 0.008],
      [RAIL_WIDTH - 0.04, FELT_TOP_Y - 0.056],
      [RAIL_WIDTH - 0.05, FELT_TOP_Y - 0.06],
    ]),
  ]
  const gapGeometry = mergeGeometries(gapParts, false)
  gapParts.forEach(part => part.dispose())
  if (gapGeometry) {
    const gaps = new THREE.Mesh(gapGeometry, new THREE.MeshStandardMaterial({
      color: '#080605',
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0,
    }))
    gaps.name = 'rail-shadow-gaps'
    gaps.receiveShadow = true
    group.add(gaps)
  }

  const wood = getTableWoodMaps()
  const woodMaterial = new THREE.MeshPhysicalMaterial({
    // The grain map is a mid oak-walnut; this tint takes it down to the lounge's dark walnut.
    color: '#b08d7c',
    map: wood.map,
    normalMap: wood.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: wood.roughnessMap,
    // The roughness map averages ~0.83: effective roughness lands near 0.44.
    roughness: 0.53,
    metalness: 0,
    envMapIntensity: 0.9,
    // Varnish over the veneer: the coat stays smooth while the grain underneath keeps its relief.
    clearcoat: 0.45,
    clearcoatRoughness: 0.2,
    // Baked occlusion (second UV set) arrives with the table model; white until then.
    aoMap: getPlaceholderOcclusionMap(),
  })
  // Apron band, underside board and trestle base (tableStructure.ts).
  const base = createTableBase(woodMaterial, RAIL_WIDTH, FELT_TOP_Y, sweepAroundEllipse)
  group.add(base.apron, ...base.parts)

  return { group, feltMaterial, brassMaterial }
}


/** House leather the per-player chair colours are pulled toward, so the set matches. */
const HOUSE_LEATHER = new THREE.Color('#5a1e22')
const CHAIR_WOOD = new THREE.Color('#3a2217')

/**
 * Padded tub-chair shell: a rounded pillow cross-section swept around the back
 * of the seat. Tall in the middle, sweeping down into low arms at the sides.
 * UVs are in world units (arc length, height) so the tufting tile stays square.
 */
const SHELL = {
  radiusX: 0.66,
  radiusZ: 0.56,
  centerZ: 0.16,
  thickness: 0.2,
  baseY: -0.12,
  backTop: 1.5,
  armTop: 0.36,
} as const
const SHELL_MAX_ANGLE = THREE.MathUtils.degToRad(118)

/** Point on the tub shell: theta around the back, r off the centreline, y absolute or on the pillow cap. */
function shellCapPoint(theta: number, capAngle: number) {
  const { radiusX, radiusZ, centerZ, thickness, backTop, armTop } = SHELL
  const across = Math.abs(theta) / SHELL_MAX_ANGLE
  const height = armTop + (backTop - armTop) * (1 - THREE.MathUtils.smoothstep(across, 0.22, 0.62))
  const lean = 0.1 * (1 - THREE.MathUtils.smoothstep(across, 0.2, 0.6))
  const sin = Math.sin(theta)
  const cos = Math.cos(theta)
  const normal = new THREE.Vector2(sin / radiusX, cos / radiusZ).normalize()
  const y = height - thickness / 2 + Math.sin(capAngle) * (thickness / 2)
  const offset = Math.cos(capAngle) * (thickness / 2) + lean * (y / backTop) * 1
  return new THREE.Vector3(sin * radiusX + normal.x * offset, y, centerZ + cos * radiusZ + normal.y * offset)
}

/** Point on the outer face of the shell at a fixed height (for nailhead trim). */
function shellSidePoint(theta: number, y: number, outward: number) {
  const { radiusX, radiusZ, centerZ, thickness } = SHELL
  const sin = Math.sin(theta)
  const cos = Math.cos(theta)
  const normal = new THREE.Vector2(sin / radiusX, cos / radiusZ).normalize()
  const offset = thickness / 2 + outward
  return new THREE.Vector3(sin * radiusX + normal.x * offset, y, centerZ + cos * radiusZ + normal.y * offset)
}

function createTubShell() {
  const { radiusX, radiusZ, centerZ, thickness, baseY, backTop, armTop } = SHELL
  const maxAngle = SHELL_MAX_ANGLE
  const segments = 40
  const capSteps = 8
  // Profile loop in (radial offset, height fraction of the pillow top).
  const profile: Array<{ r: number; top: boolean; angle: number }> = []
  profile.push({ r: -thickness / 2, top: false, angle: 0 })
  for (let step = 0; step <= capSteps; step += 1) {
    const a = Math.PI - (step / capSteps) * Math.PI
    profile.push({ r: Math.cos(a) * (thickness / 2), top: true, angle: a })
  }
  profile.push({ r: thickness / 2, top: false, angle: 0 })
  const columns = profile.length

  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const rows = segments + 1
  for (let segment = 0; segment <= segments; segment += 1) {
    const t = segment / segments
    const theta = (t * 2 - 1) * maxAngle
    const across = Math.abs(theta) / maxAngle
    const height = armTop + (backTop - armTop) * (1 - THREE.MathUtils.smoothstep(across, 0.22, 0.62))
    // Roll the top of the back outward a touch for a lounge silhouette.
    const lean = 0.1 * (1 - THREE.MathUtils.smoothstep(across, 0.2, 0.6))
    const sin = Math.sin(theta)
    const cos = Math.cos(theta)
    const normal = new THREE.Vector2(sin / radiusX, cos / radiusZ).normalize()
    for (const point of profile) {
      const y = point.top ? height - thickness / 2 + Math.sin(point.angle) * (thickness / 2) : baseY
      const lift = point.top ? lean * (y / backTop) : 0
      const x = sin * radiusX + normal.x * (point.r + lift)
      const z = centerZ + cos * radiusZ + normal.y * (point.r + lift)
      positions.push(x, y, z)
      uvs.push(theta * 0.62, y)
    }
  }
  for (let segment = 0; segment < segments; segment += 1) {
    for (let column = 0; column < columns; column += 1) {
      const next = (column + 1) % columns
      const a = segment * columns + column
      const b = (segment + 1) * columns + column
      const c = (segment + 1) * columns + next
      const d = segment * columns + next
      indices.push(a, d, b, b, d, c)
    }
  }
  // Rounded arm ends: fan each end ring into its centroid.
  for (const [ring, flip] of [[0, true], [rows - 1, false]] as const) {
    const centroid = new THREE.Vector3()
    for (let column = 0; column < columns; column += 1) {
      const index = (ring * columns + column) * 3
      centroid.x += positions[index]!
      centroid.y += positions[index + 1]!
      centroid.z += positions[index + 2]!
    }
    centroid.divideScalar(columns)
    const center = positions.length / 3
    positions.push(centroid.x, centroid.y, centroid.z)
    uvs.push(0, 0)
    for (let column = 0; column < columns; column += 1) {
      const a = ring * columns + column
      const b = ring * columns + ((column + 1) % columns)
      if (flip) indices.push(center, b, a)
      else indices.push(center, a, b)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

function paint(geometry: THREE.BufferGeometry, color: THREE.Color) {
  const count = geometry.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let index = 0; index < count; index += 1) {
    colors[index * 3] = color.r
    colors[index * 3 + 1] = color.g
    colors[index * 3 + 2] = color.b
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

function prepare(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, keepColor = false) {
  const transformed = geometry.index ? geometry.toNonIndexed() : geometry
  transformed.applyMatrix4(matrix)
  for (const name of Object.keys(transformed.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv' && !(keepColor && name === 'color')) {
      transformed.deleteAttribute(name)
    }
  }
  if (!transformed.getAttribute('uv')) {
    transformed.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(transformed.getAttribute('position').count * 2), 2))
  }
  return transformed
}

const composeMatrix = (
  position: readonly [number, number, number],
  rotation: readonly [number, number, number] = [0, 0, 0],
  scale: readonly [number, number, number] = [1, 1, 1]
) => new THREE.Matrix4().compose(
  new THREE.Vector3(...position),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
  new THREE.Vector3(...scale)
)

/**
 * A turned bar-stool leg: tapered, with a collar under the seat, two beads and
 * a swelling above the brass ferrule (a lathe profile, so it costs nothing extra).
 */
function createTurnedLegGeometry(length: number) {
  const half = length / 2
  const along = (fraction: number) => -half + fraction * length
  const profile: THREE.Vector2[] = []
  const add = (fraction: number, radius: number) => profile.push(new THREE.Vector2(radius, along(fraction)))
  add(0, 0.024)
  add(0.05, 0.03)
  add(0.2, 0.033)
  add(0.24, 0.041)
  add(0.27, 0.031)
  add(0.55, 0.036)
  add(0.6, 0.046)
  add(0.64, 0.033)
  add(0.86, 0.042)
  add(0.93, 0.05)
  add(0.97, 0.054)
  add(1, 0.05)
  return new THREE.LatheGeometry(profile, 14)
}

/** Cream contrast stitching in dashes along a curve on the chair shell. */
function stitchRow(
  color: THREE.Color,
  pointAt: (t: number) => THREE.Vector3,
  centreAt: (t: number) => THREE.Vector3,
  count: number
) {
  // A stitch is 4 cm by 8 mm of thread lying on the leather: one flat dash facing out of the
  // hide (two triangles) reads the same as the little box it used to be (twelve).
  const dash = new THREE.PlaneGeometry(0.042, 0.008)
  const parts: THREE.BufferGeometry[] = []
  const tangent = new THREE.Vector3()
  const outward = new THREE.Vector3()
  const across = new THREE.Vector3()
  const basis = new THREE.Matrix4()
  for (let index = 0; index < count; index += 1) {
    const t = (index + 0.5) / count
    const point = pointAt(t)
    tangent.subVectors(pointAt(Math.min(1, t + 0.004)), pointAt(Math.max(0, t - 0.004))).normalize()
    outward.subVectors(point, centreAt(t))
    outward.addScaledVector(tangent, -outward.dot(tangent)).normalize()
    across.crossVectors(outward, tangent)
    basis.makeBasis(tangent, across, outward).setPosition(point.clone().addScaledVector(outward, 0.0052))
    const stitch = paint(dash.clone(), color)
    parts.push(prepare(stitch, basis, true))
  }
  dash.dispose()
  return parts
}

/**
 * Button-tufted leather tub chair on four slim walnut legs with a brass foot
 * ring (the table is a high-top, so the seat sits well above the carpet).
 * Everything merges into one mesh with two material groups: upholstery, and a
 * vertex-coloured wood/brass frame.
 */
/** One chair mesh per trim colour, shared by every seat (the room never disposes it: `userData.shared`). */
const chairGeometries = new Map<string, THREE.BufferGeometry>()

export function createStylizedChair(
  upholstery: THREE.ColorRepresentation,
  trim: THREE.ColorRepresentation
) {
  const group = new THREE.Group()
  group.name = 'club-chair'

  // Lifted a little: the old mix read near-black at play distance.
  const leather = new THREE.Color(upholstery).lerp(HOUSE_LEATHER, 0.45).offsetHSL(0, 0.03, 0.04).multiplyScalar(1.12)
  // Pillowed diamonds, sunk buttons and grain are real relief (a normal map
  // from the tufting height field); the neutral albedo takes the chair colour.
  const tufting = getTuftedLeatherMaps()
  for (const texture of [tufting.map, tufting.normalMap]) {
    texture.repeat.set(3.4, 3.4)
    texture.updateMatrix()
  }
  const upholsteryMaterial = new THREE.MeshPhysicalMaterial({
    color: leather,
    map: tufting.map,
    normalMap: tufting.normalMap,
    normalScale: new THREE.Vector2(1, 1),
    roughness: 0.56,
    metalness: 0,
    envMapIntensity: 1,
    // Worn-in hide: a soft waxed coat, not a lacquer shell.
    clearcoat: 0.12,
    clearcoatRoughness: 0.5,
    sheen: 0.4,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color('#a86a6c'),
  })
  const frameMaterial = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.4,
    metalness: 0.3,
    envMapIntensity: 0.75,
  })

  const brass = new THREE.Color(trim)
  const addChairMesh = (geometry: THREE.BufferGeometry) => {
    const chairMesh = new THREE.Mesh(geometry, [upholsteryMaterial, frameMaterial])
    chairMesh.castShadow = true
    chairMesh.receiveShadow = true
    chairMesh.name = 'club-chair-mesh'
    group.add(chairMesh)
  }
  // Every seat's chair is the same shape: built once, then shared (eight builds of about
  // 7,000 triangles each were part of the room's load).
  const geometryKey = brass.getHexString()
  const sharedGeometry = chairGeometries.get(geometryKey)
  if (sharedGeometry) {
    addChairMesh(sharedGeometry)
    return { group, materials: [upholsteryMaterial, frameMaterial] }
  }
  const upholsteryParts: THREE.BufferGeometry[] = []
  const frameParts: THREE.BufferGeometry[] = []

  upholsteryParts.push(prepare(createTubShell(), new THREE.Matrix4()))

  // Plump seat cushion with a rolled front edge.
  const cushion = new THREE.LatheGeometry([
    new THREE.Vector2(0, -0.1),
    new THREE.Vector2(0.5, -0.1),
    new THREE.Vector2(0.6, -0.07),
    new THREE.Vector2(0.64, 0),
    new THREE.Vector2(0.61, 0.07),
    new THREE.Vector2(0.52, 0.1),
    new THREE.Vector2(0, 0.12),
  ], 36)
  upholsteryParts.push(prepare(cushion, composeMatrix([0, -0.06, 0.12], [0, 0, 0], [1, 1, 0.82])))

  // Walnut seat rail under the cushion.
  const apron = paint(new THREE.CylinderGeometry(0.6, 0.56, 0.12, 36, 1, true), CHAIR_WOOD)
  frameParts.push(prepare(apron, composeMatrix([0, -0.2, 0.12], [0, 0, 0], [1, 1, 0.82]), true))
  const piping = paint(new THREE.TorusGeometry(0.61, 0.018, 5, 36), brass)
  frameParts.push(prepare(piping, composeMatrix([0, -0.145, 0.12], [Math.PI / 2, 0, 0], [1, 0.82, 1]), true))

  // Brass piping along both crest edges of the shell, from arm tip over the
  // back to the other arm: the silhouette-defining line of a lounge chair.
  for (const capAngle of [Math.PI * 0.2, Math.PI * 0.8]) {
    const points: THREE.Vector3[] = []
    for (let step = 0; step <= 48; step += 1) {
      points.push(shellCapPoint(((step / 48) * 2 - 1) * SHELL_MAX_ANGLE * 0.985, capAngle))
    }
    // (A 1.3 cm tube: 56 spans and 5 sides hold the curve and the roundness at any seat's distance.)
    const tube = paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 56, 0.013, 5, false), brass)
    frameParts.push(prepare(tube, new THREE.Matrix4(), true))
  }
  // Contrast stitching just below the piping, on the inner face (the side the
  // sitter and the camera see over the table) and on the outer face.
  const thread = new THREE.Color('#dccb9f')
  for (const capAngle of [Math.PI * 0.9, Math.PI * 0.1]) {
    const pointAt = (t: number) => shellCapPoint((t * 2 - 1) * SHELL_MAX_ANGLE * 0.96, capAngle)
    const centreAt = (t: number) => shellCapPoint((t * 2 - 1) * SHELL_MAX_ANGLE * 0.96, Math.PI / 2)
    frameParts.push(...stitchRow(thread, pointAt, centreAt, 84))
  }
  // Row of brass nailheads around the lower outer skirt of the shell.
  // (Domes the size of a thumbnail, and only the outer half shows.)
  const nailGeometry = new THREE.SphereGeometry(0.023, 6, 4)
  for (let step = 0; step <= 34; step += 1) {
    const theta = ((step / 34) * 2 - 1) * SHELL_MAX_ANGLE * 0.96
    const point = shellSidePoint(theta, 0.06, 0.004)
    frameParts.push(prepare(paint(nailGeometry.clone(), brass), composeMatrix([point.x, point.y, point.z]), true))
  }
  nailGeometry.dispose()

  // Four slim, slightly splayed legs down to the carpet (floor is ~2 below the seat root).
  const floorY = -2.02
  const legTopY = -0.24
  const legLength = legTopY - floorY
  for (const [x, z] of [[-0.42, -0.2], [0.42, -0.2], [-0.4, 0.46], [0.4, 0.46]] as const) {
    const splayX = Math.sign(x) * 0.06
    const splayZ = (z > 0.1 ? 1 : -1) * 0.05
    // Chunkier than before (x1.5 radius): the old legs read as spindly under the tall tub.
    const leg = paint(createTurnedLegGeometry(legLength).scale(1.5, 1, 1.5), CHAIR_WOOD)
    const tilt: [number, number, number] = [-splayZ / legLength, 0, splayX / legLength]
    frameParts.push(prepare(leg, composeMatrix([x + splayX / 2, (legTopY + floorY) / 2, z + splayZ / 2], tilt), true))
    // Dark turned foot with a slim brass band (no bright gold tip on the carpet).
    const foot = paint(new THREE.CylinderGeometry(0.058, 0.066, 0.06, 12), CHAIR_WOOD)
    frameParts.push(prepare(foot, composeMatrix([x + splayX, floorY + 0.03, z + splayZ]), true))
    const band = paint(new THREE.CylinderGeometry(0.06, 0.06, 0.012, 12), new THREE.Color('#6a4f28'))
    frameParts.push(prepare(band, composeMatrix([x + splayX, floorY + 0.075, z + splayZ]), true))
    // Brass collar where the leg meets the seat rail.
    const collar = paint(new THREE.CylinderGeometry(0.066, 0.075, 0.05, 12), new THREE.Color('#5a4322'))
    frameParts.push(prepare(collar, composeMatrix([x, legTopY - 0.02, z]), true))
  }
  // Walnut stretchers tie the legs together so the frame reads as one piece.
  for (const [ax, az, bx, bz] of [[-0.4, 0.46, 0.4, 0.46], [-0.42, -0.2, 0.42, -0.2], [-0.4, 0.46, -0.42, -0.2], [0.4, 0.46, 0.42, -0.2]] as const) {
    const length = Math.hypot(bx - ax, bz - az)
    const bar = paint(new THREE.CylinderGeometry(0.03, 0.03, length, 8), CHAIR_WOOD)
    bar.rotateX(Math.PI / 2)
    bar.rotateY(Math.atan2(bx - ax, bz - az))
    bar.translate((ax + bx) / 2, -1.62, (az + bz) / 2)
    frameParts.push(prepare(bar, new THREE.Matrix4(), true))
  }
  // Swivel hub under the cushion: a brass-edged plate, a short column and four
  // spokes out to the legs, so the seat reads as a proper swivel stool frame and
  // not a tub floating on sticks. It stays well above the players' shins.
  const hubX = 0
  const hubZ = 0.12
  const plate = paint(new THREE.CylinderGeometry(0.34, 0.36, 0.05, 28), CHAIR_WOOD)
  frameParts.push(prepare(plate, composeMatrix([hubX, -0.29, hubZ]), true))
  const plateRim = paint(new THREE.TorusGeometry(0.355, 0.012, 5, 28), brass)
  frameParts.push(prepare(plateRim, composeMatrix([hubX, -0.29, hubZ], [Math.PI / 2, 0, 0]), true))
  const column = paint(new THREE.CylinderGeometry(0.07, 0.09, 0.3, 14), CHAIR_WOOD)
  frameParts.push(prepare(column, composeMatrix([hubX, -0.47, hubZ]), true))
  const hubBand = paint(new THREE.CylinderGeometry(0.095, 0.095, 0.03, 14), brass)
  frameParts.push(prepare(hubBand, composeMatrix([hubX, -0.6, hubZ]), true))
  for (const [x, z] of [[-0.42, -0.2], [0.42, -0.2], [-0.4, 0.46], [0.4, 0.46]] as const) {
    const length = Math.hypot(x - hubX, z - hubZ)
    const spoke = paint(new THREE.CylinderGeometry(0.028, 0.034, length, 8), CHAIR_WOOD)
    spoke.rotateX(Math.PI / 2)
    spoke.rotateY(Math.atan2(x - hubX, z - hubZ))
    spoke.translate((x + hubX) / 2, -0.6, (z + hubZ) / 2)
    frameParts.push(prepare(spoke, new THREE.Matrix4(), true))
  }
  // Brass foot ring where the players rest their feet.
  const footRing = paint(new THREE.TorusGeometry(0.5, 0.022, 6, 36), brass)
  frameParts.push(prepare(footRing, composeMatrix([0, -1.25, 0.13], [Math.PI / 2, 0, 0], [1.04, 0.86, 1]), true))

  const upholsteryGeometry = mergeGeometries(upholsteryParts, false)
  const frameGeometry = mergeGeometries(frameParts, false)
  upholsteryParts.forEach(part => part.dispose())
  frameParts.forEach(part => part.dispose())
  if (upholsteryGeometry && frameGeometry) {
    // Multi-material merge needs matching attributes; upholstery ignores colour.
    paint(upholsteryGeometry, new THREE.Color('#ffffff'))
    const merged = mergeGeometries([upholsteryGeometry, frameGeometry], true)
    upholsteryGeometry.dispose()
    frameGeometry.dispose()
    if (merged) {
      merged.userData.shared = true
      chairGeometries.set(geometryKey, merged)
      addChairMesh(merged)
    }
  }

  return { group, materials: [upholsteryMaterial, frameMaterial] }
}
