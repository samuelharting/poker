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
 *
 * And the lights run in ONE loop. three writes the whole lighting code out once per light, seven
 * times over in this room; the driver then compiles seven copies of it for every material, which was
 * most of what the first visit waited for. The loop does the same sums in the same order.
 */
const SPECULAR = 'BRDF_GGX_Multiscatter( directLight.direction, geometryViewDir, geometryNormal, material )'
const RE_DIRECT = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );'

const LIGHTS_START = '#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )'
const LIGHTS_END = '#if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )'
/**
 * Point, spot and directional lights in one loop, for the shadows this room has (none, or the key
 * spot's). The bound hangs on a uniform (it never changes the number) so the compiler cannot write
 * the loop out again. The shadow is read before the loop: at most one light has one.
 */
const ONE_LIGHT_LOOP = /* glsl */ `#if ( NUM_POINT_LIGHTS + NUM_SPOT_LIGHTS + NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct ) && NUM_POINT_LIGHT_SHADOWS == 0 && NUM_DIR_LIGHT_SHADOWS == 0 && NUM_SPOT_LIGHT_MAPS == 0 && NUM_SPOT_LIGHT_SHADOWS <= 1 && ! defined( TOON )
	float keyShadow = 1.0;
	#if defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_SHADOWS > 0
		if ( receiveShadow ) keyShadow = getShadow( spotShadowMap[ 0 ], spotLightShadows[ 0 ].shadowMapSize, spotLightShadows[ 0 ].shadowIntensity, spotLightShadows[ 0 ].shadowBias, spotLightShadows[ 0 ].shadowRadius, vSpotLightCoord[ 0 ] );
	#endif
	int lightTotal = NUM_POINT_LIGHTS + NUM_SPOT_LIGHTS + NUM_DIR_LIGHTS + int( min( ambientLightColor.x, 0.0 ) );
	for ( int lightIndex = 0; lightIndex < lightTotal; lightIndex ++ ) {
		directLight.visible = false;
		#if NUM_POINT_LIGHTS > 0
			if ( lightIndex < NUM_POINT_LIGHTS ) getPointLightInfo( pointLights[ lightIndex ], geometryPosition, directLight );
		#endif
		#if NUM_SPOT_LIGHTS > 0
			if ( lightIndex >= NUM_POINT_LIGHTS && lightIndex < NUM_POINT_LIGHTS + NUM_SPOT_LIGHTS ) getSpotLightInfo( spotLights[ lightIndex - NUM_POINT_LIGHTS ], geometryPosition, directLight );
			if ( lightIndex == NUM_POINT_LIGHTS ) directLight.color *= keyShadow;
		#endif
		#if NUM_DIR_LIGHTS > 0
			if ( lightIndex >= NUM_POINT_LIGHTS + NUM_SPOT_LIGHTS ) getDirectionalLightInfo( directionalLights[ lightIndex - NUM_POINT_LIGHTS - NUM_SPOT_LIGHTS ], directLight );
		#endif
		if ( directLight.visible ) { ${RE_DIRECT} }
	}
#else
`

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
  // A surface facing away from a light gets nothing from it: stop before the highlight sums. (The
  // wrapped light of skin and cloth, avatarStyle.ts, reaches past the edge and opts out.)
  chunks.lights_physical_pars_fragment = chunks.lights_physical_pars_fragment.replace(
    'vec3 irradiance = dotNL * directLight.color;',
    `vec3 irradiance = dotNL * directLight.color;
	#if ! defined( WRAPPED_LIGHT ) && ! defined( USE_CLEARCOAT )
		if ( dotNL <= 0.0 ) return;
	#endif`
  )
  const begin = chunks.lights_fragment_begin
  const from = begin.indexOf(LIGHTS_START)
  const to = begin.indexOf(LIGHTS_END)
  // (three's text changed: its own loops stay.)
  if (from >= 0 && to > from) chunks.lights_fragment_begin = `${begin.slice(0, from)}${ONE_LIGHT_LOOP}${begin.slice(from, to)}#endif\n\n${begin.slice(to)}`
}

applyShaderTweaks()
