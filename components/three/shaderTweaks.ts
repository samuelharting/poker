import * as THREE from 'three'

/**
 * Cheaper direct lighting for every lit material in the room (import this before any material compiles).
 *
 * three's physical light loop uses BRDF_GGX_Multiscatter: on top of the highlight it reads the DFG
 * table twice PER LIGHT to give rough metals back a few percent of lost energy. With seven direct
 * lights that is 14 texture reads per pixel per layer, and it is also what made the player shaders
 * take seconds to link. The plain GGX highlight is visually the same here (the environment light
 * keeps its multiscatter term), so the direct lights use that.
 *
 * A light that is switched off (the win accent, most of the time) or out of range is skipped.
 */
const SPECULAR = 'BRDF_GGX_Multiscatter( directLight.direction, geometryViewDir, geometryNormal, material )'
const RE_DIRECT = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );'

let applied = false

export function applyShaderTweaks() {
  if (applied) return
  applied = true
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>
  chunks.lights_physical_pars_fragment = chunks.lights_physical_pars_fragment!.replace(
    SPECULAR,
    'BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material )'
  )
  // Table reads without implicit derivatives, so they are legal (and cheap to compile) inside branches.
  chunks.lights_physical_pars_fragment = chunks.lights_physical_pars_fragment.replace(
    /texture2D\( dfgLUT, (vec2\([^;]*?\)) \)\.rg/g,
    'textureLod( dfgLUT, $1, 0.0 ).rg'
  )
  chunks.lights_fragment_begin = chunks.lights_fragment_begin!.split(RE_DIRECT).join(`if ( directLight.visible ) { ${RE_DIRECT} }`)
}

applyShaderTweaks()
