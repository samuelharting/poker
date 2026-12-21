import * as THREE from 'three'
import { DEFAULT_PLAYER_AVATAR_CUSTOMIZATION } from '@/lib/profile'
import { isRealisticAvatarRig } from './avatarRigAdapter'
import { clothTrim, hairHighlights, hashString, pickHairColor, pickOutfitPalette, pickRealisticSkinShift, pickRealisticSuit } from './avatarWardrobe'

/**
 * Physically based look for the rigged avatars: every avatar surface is a
 * MeshStandardMaterial sharing ONE patched program (`avatarSurfaceLook`), with
 * per-material uniforms choosing the surface role:
 *  - skin: wrapped, red-scattering diffuse (a cheap subsurface look), procedural
 *    pores and fine skin relief, mottled tone and roughness variation;
 *  - hair: strand streaks plus a two-lobe Kajiya-Kay anisotropic highlight;
 *  - cloth / hard surfaces: weave, folds, hems and stitches (below), physical
 *    roughness/metalness per fabric, and a soft sheen on fuzzy cloth.
 * A small named indirect fill (AVATAR_INDIRECT_FILL) keeps faces readable
 * under the single warm bulb without any emissive or unlit hacks.
 */

/** Material roles inside the shared avatar program (uAvatarSurface.x). */
export type AvatarSurfaceRole = 'cloth' | 'skin' | 'hair' | 'lips' | 'body'

/** The avatars' material type (was MeshToonMaterial). */
export type AvatarSurfaceMaterial = THREE.MeshStandardMaterial

const ROLE_KEY = 'avatarRole'
const LOOK_KEY = 'avatarLook'

/**
 * Indirect (ambient, hemisphere and environment) light multiplier on avatars:
 * a stand-in for the bounce light a lit felt table and a small room put on
 * people, which the scene's dim IBL (environmentIntensity 0.3) underplays.
 * Skin gets a little more so faces never fall to black away from the bulb.
 */
export const AVATAR_INDIRECT_FILL = { skin: 2.1, hair: 1.6, cloth: 1.7 }

/** Per-channel diffuse wrap (r, g, b): red light scatters furthest under skin. */
const SKIN_WRAP: [number, number, number] = [0.52, 0.26, 0.18]
const CLOTH_WRAP = 0.12

/** Physical roughness / metalness per surface. */
const SKIN_ROUGHNESS = 0.6
const HAIR_ROUGHNESS = 0.72

/**
 * Cloth, leather, plastic and metal character for the toon materials, all in
 * the one shared avatar program. Each material carries its own small set of
 * uniforms (see FABRIC_PRESETS); skin, hair and eyes keep `active = 0` and
 * skip the block entirely. Detail is procedural in the bind-pose "fabric
 * frame" (metres, Y up, hips at the origin) so weave, folds and creases stick
 * to the cloth as the rig moves:
 *  - weave / knit / leather grain / felt fuzz, faded out by its own screen
 *    footprint so it only shows up close and never shimmers;
 *  - heather mottling (and denim slubs) at a scale that still reads at the table;
 *  - soft drape folds plus crease rings around elbows, shoulders, waist and
 *    knees (the `fabricJoint` attribute, from the skin weights), as a bumped
 *    normal that the toon ramp turns into painted folds, and ambient darkening
 *    in the valleys;
 *  - turned hems, cuffs and collars with a stitch line (`fabricEdge`: distance
 *    to the cloth piece's open border);
 *  - a posterized highlight for satin, leather, plastic and metal, and a
 *    fuzzier or flatter rim for fleece, felt and matte cotton.
 */
const FABRIC_VERTEX_PARS = /* glsl */ `
attribute vec2 fabricEdge;
attribute vec3 fabricJoint;
// 1 on eyeballs (realistic heads; see avatarRigAdapter), 0 elsewhere (missing attribute).
attribute float avatarEye;
varying float vAvatarEye;
// 1 on the head skin under the hair cards (painted scalp hair), 0 elsewhere.
attribute float avatarScalp;
varying float vAvatarScalp;
uniform mat4 uFabricFrame;
varying vec3 vFabricP;
varying vec3 vFabricN;
varying vec2 vFabricEdge;
varying vec3 vFabricJoint;
`

const FABRIC_VERTEX = /* glsl */ `
#ifdef USE_SKINNING
  vec4 fabricBindP = bindMatrix * vec4(position, 1.0);
  vec3 fabricBindN = mat3(bindMatrix) * normal;
#else
  vec4 fabricBindP = vec4(position, 1.0);
  vec3 fabricBindN = normal;
#endif
  vFabricP = (uFabricFrame * fabricBindP).xyz;
  vFabricN = mat3(uFabricFrame) * fabricBindN;
  vFabricEdge = fabricEdge;
  vFabricJoint = fabricJoint;
  vAvatarEye = avatarEye;
  vAvatarScalp = avatarScalp;
`

const FABRIC_FRAGMENT_PARS = /* glsl */ `
uniform vec4 uFabricA;
uniform vec4 uFabricB;
uniform vec4 uFabricC;
uniform vec4 uFabricD;
uniform vec4 uFabricE;
uniform vec3 uFabricStitch;
// x role (0 cloth, 1 skin, 2 hair, 3 lips), y wrap scale, z micro-detail strength, w indirect fill.
uniform vec4 uAvatarSurface;
// Body role: tone multiplier for the bare skin of the body texture (matches it to the face).
uniform vec3 uAvatarSkinTone;
// Realistic players only (zero elsewhere, which is the old look): x colour-map LOD bias,
// y body-texture cloth weave relief, z body-texture cloth sheen, w seated mid-scale detail.
uniform vec4 uAvatarDetail;
// Realistic players only (zero elsewhere): rgb linear suit dye for the body texture's dark cloth, w its strength.
uniform vec4 uAvatarDye;
// Realistic players only (zero elsewhere): x cloth roughness scale, y cloth lamp rim,
// z skin oil glint (forehead, nose, cheekbones), w skin under-plane shade (brow, nose, jaw).
uniform vec4 uAvatarFinish;
varying vec3 vFabricP;
varying vec3 vFabricN;
varying vec2 vFabricEdge;
varying vec3 vFabricJoint;
varying float vAvatarEye;
varying float vAvatarScalp;
`
/**
 * Shared GLSL for any physical avatar-like surface (the avatar program and the
 * first-person hands): lighting globals, the hair highlight, value noise with
 * gradient, a derivative bump and the weave cells. Needs vViewPosition (standard).
 */
export const AVATAR_SHADING_GLSL = /* glsl */ `
// Set in main() by the surface pass, read by the patched RE_Direct_Physical.
vec3 avatarWrap = vec3(0.0);
// 1 on skin (not eyes, scalp or nails): hue-stable light and a softer two-lobe specular.
float avatarSkinLobe = 0.0;
// 1 where a mixed clothes-and-skin texture shows skin (role "body"): skin fill and scatter there.
float avatarSkinMask = 0.0;
vec3 avatarStrand = vec3(0.0);
vec3 avatarHairTint = vec3(0.0);
float avatarHairGloss = 0.0;
// Two-lobe Kajiya-Kay hair highlight: a near-white primary shifted toward the
// tips and a broader, hair-tinted secondary shifted toward the roots.
// Skin: a coloured light (the green felt bounce) must not tint skin green at the terminator.
vec3 avatarSkinLight(vec3 color) {
  if (avatarSkinLobe <= 0.0) return color;
  float limit = max(color.r, color.b) * 1.02;
  return vec3(color.r, mix(color.g, min(color.g, limit), avatarSkinLobe), color.b);
}
vec3 avatarHairSpecular(vec3 L, vec3 V, vec3 N) {
  vec3 H = normalize(L + V);
  vec3 T1 = normalize(avatarStrand + N * 0.1);
  vec3 T2 = normalize(avatarStrand - N * 0.16);
  float d1 = dot(T1, H);
  float d2 = dot(T2, H);
  float s1 = pow(sqrt(max(0.0, 1.0 - d1 * d1)), 140.0);
  float s2 = pow(sqrt(max(0.0, 1.0 - d2 * d2)), 34.0);
  float facing = smoothstep(-0.1, 0.35, dot(N, L));
  return (vec3(0.11) * s1 + avatarHairTint * s2 * 0.32) * avatarHairGloss * facing;
}
float fabricHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float fabricNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(fabricHash(i), fabricHash(i + vec3(1.0, 0.0, 0.0)), f.x), mix(fabricHash(i + vec3(0.0, 1.0, 0.0)), fabricHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(fabricHash(i + vec3(0.0, 0.0, 1.0)), fabricHash(i + vec3(1.0, 0.0, 1.0)), f.x), mix(fabricHash(i + vec3(0.0, 1.0, 1.0)), fabricHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z
  );
}
// Value noise with its analytic gradient (xyz), for smooth bumped folds.
vec4 fabricNoiseD(vec3 x) {
  vec3 i = floor(x);
  vec3 w = fract(x);
  vec3 u = w * w * (3.0 - 2.0 * w);
  vec3 du = 6.0 * w * (1.0 - w);
  float a = fabricHash(i);
  float b = fabricHash(i + vec3(1.0, 0.0, 0.0));
  float c = fabricHash(i + vec3(0.0, 1.0, 0.0));
  float d = fabricHash(i + vec3(1.0, 1.0, 0.0));
  float e = fabricHash(i + vec3(0.0, 0.0, 1.0));
  float f = fabricHash(i + vec3(1.0, 0.0, 1.0));
  float g = fabricHash(i + vec3(0.0, 1.0, 1.0));
  float h = fabricHash(i + vec3(1.0, 1.0, 1.0));
  float k1 = b - a;
  float k2 = c - a;
  float k3 = e - a;
  float k4 = a - b - c + d;
  float k5 = a - c - e + g;
  float k6 = a - b - e + f;
  float k7 = -a + b + c - d + e - f - g + h;
  float value = a + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z;
  vec3 gradient = du * vec3(
    k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
    k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
    k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y
  );
  return vec4(value, gradient);
}
// Perturb the shading normal by a height gradient G given in the space of P
// (chained through the per-triangle screen derivatives of P).
vec3 avatarBump(vec3 n, vec3 G, vec3 P) {
  vec3 dx = dFdx(-vViewPosition);
  vec3 dy = dFdy(-vViewPosition);
  float hx = dot(G, dFdx(P));
  float hy = dot(G, dFdy(P));
  vec3 r1 = cross(dy, n);
  vec3 r2 = cross(n, dx);
  float det = dot(dx, r1);
  vec3 grad = sign(det) * (hx * r1 + hy * r2);
  return normalize(abs(det) * n - grad);
}
// One planar weave cell pattern in -1..1: 1 twill, 2 plain weave, 3 knit, 4 open mesh.
float fabricWeave(vec2 c, float kind) {
  if (kind < 1.5) return sin(6.2832 * (c.x + c.y)) * 0.75 + sin(12.566 * c.y) * 0.25;
  if (kind < 2.5) return (sin(6.2832 * c.x) + sin(6.2832 * c.y)) * 0.5;
  if (kind < 3.5) {
    float column = abs(fract(c.x) - 0.5);
    return sin(6.2832 * (c.y * 1.3 + column * 1.1)) * 0.6 - smoothstep(0.38, 0.5, column) * 0.8;
  }
  return 0.25 - smoothstep(0.22, 0.34, 0.5 - length(fract(c) - 0.5)) * 1.25;
}
`

const FABRIC_SURFACE = /* glsl */ `
  float fabricShade = 1.0;
  float fabricRaise = 0.0;
  if (uFabricD.x > 0.5) {
    vec3 fabP = vFabricP;
    vec3 fabN = normalize(vFabricN + vec3(1e-5));
    // Folds: a soft vertical drape everywhere, crease rings where the skin
    // weights say a joint bends. Heights are in metres of cloth, with analytic
    // gradients (not screen derivatives, which break into 2x2 pixel blocks).
    // Ridged noise stretched along gravity: soft hanging folds with crisp valleys.
    const vec3 fabS1 = vec3(9.0, 2.2, 9.0);
    const vec3 fabS2 = vec3(21.0, 5.5, 21.0);
    vec4 fabN1 = fabricNoiseD(fabP * fabS1);
    vec4 fabN2 = fabricNoiseD(fabP * fabS2 + 7.1);
    float fabSide = sign(fabN1.x * 2.0 - 1.0);
    float drape = (1.0 - abs(fabN1.x * 2.0 - 1.0)) * 0.7 + fabN2.x * 0.3;
    vec3 drapeG = -fabSide * 2.0 * fabN1.yzw * fabS1 * 0.7 + fabN2.yzw * fabS2 * 0.3;
    float fabKd = 0.016 * uFabricB.x;
    float fabH = (drape - 0.55) * fabKd;
    vec3 fabG = drapeG * fabKd;
    float fabJ = length(vFabricJoint);
    vec3 fabAxis = vFabricJoint / max(fabJ, 1e-4);
    vec4 fabWarp = fabricNoiseD(fabP * 24.0);
    float fabPhase = dot(fabP, fabAxis) * 160.0 + fabWarp.x * 2.6;
    float fabRing = sin(fabPhase);
    vec3 fabRingG = cos(fabPhase) * (fabAxis * 160.0 + fabWarp.yzw * 62.4);
    float fabBreak = smoothstep(0.3, 0.7, fabricNoise(fabP * 14.0 + 3.7));
    float fabT = clamp((fabRing - 0.3) / 0.7, 0.0, 1.0);
    float fabJm = smoothstep(0.08, 0.7, fabJ) * fabBreak * 0.0045 * uFabricB.y;
    fabH -= fabT * fabT * (3.0 - 2.0 * fabT) * fabJm;
    fabG -= 6.0 * fabT * (1.0 - fabT) / 0.7 * fabRingG * fabJm;
    fabricRaise = fabH;
    // Bump the shading normal: chain the fabric-space gradient through the
    // per-triangle screen derivatives of the fabric position.
    vec3 fabDx = dFdx(-vViewPosition);
    vec3 fabDy = dFdy(-vViewPosition);
    float fabGl = length(fabG);
    fabG *= min(1.0, 0.9 / max(fabGl, 1e-5));
    float fabHx = dot(fabG, dFdx(fabP));
    float fabHy = dot(fabG, dFdy(fabP));
    vec3 fabR1 = cross(fabDy, normal);
    vec3 fabR2 = cross(normal, fabDx);
    float fabDet = dot(fabDx, fabR1);
    vec3 fabGrad = sign(fabDet) * (fabHx * fabR1 + fabHy * fabR2);
    normal = normalize(abs(fabDet) * normal - fabGrad);
    // Valleys of folds and creases hold a little shadow.
    fabricShade *= 1.0 - clamp(-fabH / 0.01, 0.0, 1.0) * 0.3 * max(uFabricB.x, uFabricB.y);

    // Weave, knit, grain or fuzz: only where it spans enough pixels to read.
    vec3 fabQ = fabP * uFabricA.y;
    float fabFoot = length(fwidth(fabQ));
    float fabFine = 1.0 - smoothstep(0.1, 0.28, fabFoot);
    float fabWeave = 0.0;
    if (uFabricA.x > 4.5) {
      fabWeave = (fabricNoise(fabQ) + fabricNoise(fabQ * 2.7 + 5.3) * 0.5) * 1.33 - 1.0;
      if (uFabricA.x < 5.5) fabWeave = 0.6 - abs(fabWeave) * 1.9;
    } else if (uFabricA.x > 0.5) {
      vec3 fabW = pow(abs(fabN), vec3(4.0));
      fabW /= fabW.x + fabW.y + fabW.z + 1e-5;
      fabWeave = fabricWeave(fabQ.yz, uFabricA.x) * fabW.x + fabricWeave(fabQ.xz, uFabricA.x) * fabW.y + fabricWeave(fabQ.xy, uFabricA.x) * fabW.z;
    }
    fabricShade *= 1.0 + fabWeave * uFabricA.z * fabFine;
    // Heathered tone that still reads at table distance (denim: long slubs).
    vec3 fabM = uFabricD.w > 0.5 ? fabP * vec3(120.0, 9.0, 120.0) : fabP * 55.0;
    float fabMottle = fabricNoise(fabM) + fabricNoise(fabM * 2.9 + 1.7) * 0.5 * (1.0 - smoothstep(0.3, 0.8, length(fwidth(fabM * 2.9))));
    fabricShade *= 1.0 + (fabMottle - 0.75) * uFabricA.w;

    // Hems, cuffs and collars: a turned edge band, a lighter rolled lip and a stitch line.
    // (Derivatives stay outside any varying-dependent branch.)
    float fabNearEdge = step(0.001, vFabricEdge.x);
    float fabD = (1.0 - vFabricEdge.x) * 0.06;
    float fabDw = fwidth(fabD);
    float fabDashT = dot(fabP, vec3(96.0, 83.0, 91.0));
    float fabDashW = fwidth(fabDashT);
    float fabBand = 1.0 - smoothstep(0.006, 0.02, fabD);
    float fabLip = 1.0 - smoothstep(0.0, 0.0045, fabD);
    fabricShade *= 1.0 - uFabricB.z * (fabBand * 0.42 - fabLip * 0.5) * fabNearEdge;
    float fabLineW = max(fabDw, 0.0011);
    float fabLine = 1.0 - smoothstep(fabLineW * 0.6, fabLineW * 1.6, abs(fabD - 0.021));
    float fabDash = mix(0.55, step(0.42, fract(fabDashT)), 1.0 - smoothstep(0.3, 0.7, fabDashW));
    float fabStitch = fabLine * fabDash * uFabricB.w * (1.0 - smoothstep(0.004, 0.009, fabDw)) * fabNearEdge;
    vec3 fabBase = diffuseColor.rgb;
    // Denim and suede wear pale on the raised ridges of folds.
    diffuseColor.rgb = mix(fabBase, fabBase * 1.45 + vec3(0.025), uFabricC.w * smoothstep(0.0, 0.003, fabH));
    diffuseColor.rgb *= fabricShade;
    // Hard plastics: deeper, more saturated body colour; the gloss does the rest.
    if (uFabricE.y > 0.0) {
      float fabL = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
      diffuseColor.rgb = mix(vec3(fabL), diffuseColor.rgb, 1.0 + uFabricE.y) * (1.0 - uFabricE.y * 0.3);
    }
    vec3 fabThread = dot(uFabricStitch, vec3(1.0)) > 0.0 ? uFabricStitch : fabBase * 0.72;
    diffuseColor.rgb = mix(diffuseColor.rgb, fabThread, fabStitch * 0.7);
  }
`

const vec3Literal = (v: readonly [number, number, number]) => `vec3(${v.map(x => x.toFixed(3)).join(', ')})`
/** The skin's per-channel diffuse wrap as a GLSL vec3 literal (shared with the first-person hands). */
export const AVATAR_SKIN_WRAP_GLSL = vec3Literal(SKIN_WRAP)

/** Skin, lips and hair (roles 1..3); cloth only sets its wrap. Runs after the fabric pass. */
const AVATAR_SURFACE = /* glsl */ `
  {
    float avRole = uAvatarSurface.x;
    vec3 avP = vFabricP;
    if (avRole > 0.5 && avRole < 1.5 || avRole > 2.5 && avRole < 3.5) {
      // ---- skin and lips ----
      avatarWrap = ${vec3Literal(SKIN_WRAP)} * uAvatarSurface.y;
      // Thin, curved parts (nose, ears, lips, fingers) let more blood-red light through:
      // screen-space curvature of the interpolated normal, in 1/metre-ish units of the view.
      float avCurv = length(fwidth(normal)) / max(length(fwidth(-vViewPosition)), 1e-5);
      // (skin only: small decal sheets, the mouth and eye domes always read as thin).
      float avThin = smoothstep(18.0, 70.0, avCurv) * step(avRole, 1.5) * (1.0 - vAvatarEye) * (1.0 - vAvatarScalp);
      diffuseColor.rgb *= mix(vec3(1.0), vec3(1.07, 0.9, 0.88), avThin * 0.55);
      if (uAvatarSurface.z > 0.0) {
        // Mottled tone (faint red and sallow patches) that reads at table distance.
        float avM = fabricNoise(avP * 38.0) * 0.6 + fabricNoise(avP * 110.0 + 4.3) * 0.4;
        diffuseColor.rgb *= mix(vec3(0.965, 0.985, 1.0), vec3(1.04, 0.985, 0.965), avM);
        // Pores (~1.4 mm cells) and fine relief (~4 mm), each faded by its own screen footprint.
        vec3 avQ = avP * 700.0;
        float avPoreFine = 1.0 - smoothstep(0.2, 0.7, length(fwidth(avQ)));
        float avReliefFine = 1.0 - smoothstep(0.2, 0.7, length(fwidth(avP * 230.0)));
        vec4 avPore = fabricNoiseD(avQ);
        vec4 avRelief = fabricNoiseD(avP * 230.0 + 3.1);
        float avPit = 1.0 - smoothstep(0.0, 0.35, avPore.x);
        vec3 avG = avPore.yzw * (700.0 * 0.00011 * avPoreFine) + avRelief.yzw * (230.0 * 0.00016 * avReliefFine);
        normal = avatarBump(normal, avG * uAvatarSurface.z * (1.0 - vAvatarEye), avP);
        // Oilier and smoother in patches, a touch rougher in the pores.
        float avOil = fabricNoise(avP * 14.0 + 9.0);
        roughnessFactor = clamp(roughnessFactor * (0.85 + 0.3 * avOil) + avPit * avPoreFine * 0.1, 0.4, 0.95);
        diffuseColor.rgb *= 1.0 - avPit * avPoreFine * 0.06;
      }
      if (uAvatarDetail.w > 0.0 && avRole < 1.5) {
        // (Players round 3) Seated detail. From the hero's seat a head is about 70 to 140 px tall
        // (2 to 4 mm a pixel), where the pores and fine relief above have faded out. Mid-scale
        // relief (~1 cm and ~2.6 cm) and patchy oil keep the highlight breaking up over the form
        // instead of sliding over a smooth plastic sheet. Faded by its own footprint (no shimmer).
        float avSkinD = uAvatarDetail.w * (1.0 - vAvatarEye) * (1.0 - vAvatarScalp);
        vec4 avMid = fabricNoiseD(avP * 95.0 + 11.3);
        vec4 avBig = fabricNoiseD(avP * 38.0 + 2.7);
        float avMidFine = 1.0 - smoothstep(0.35, 0.9, length(fwidth(avP * 95.0)));
        vec3 avMG = avMid.yzw * (95.0 * 0.00016 * avMidFine) + avBig.yzw * (38.0 * 0.0003);
        normal = avatarBump(normal, avMG * avSkinD, avP);
        float avPatch = avBig.x * 0.6 + mix(0.5, avMid.x, avMidFine) * 0.4;
        roughnessFactor = clamp(roughnessFactor * (1.0 + (avPatch - 0.5) * 0.55 * avSkinD), 0.3, 0.98);
        // Painted short hair on the scalp: tight curls with dark gaps and a soft hair sheen across
        // the crown, instead of a flat matte cap. (No derivatives below: the mask is per pixel.)
        float avCurlFine = 1.0 - smoothstep(0.25, 0.8, length(fwidth(avP * 420.0)));
        float avScalpD = uAvatarDetail.w * vAvatarScalp;
        float avCurl = fabricNoise(avP * 420.0 + 6.1) * 0.6 + fabricNoise(avP * 150.0 + 2.2) * 0.4;
        diffuseColor.rgb *= 1.0 + (mix(0.5, avCurl, 0.35 + 0.65 * avCurlFine) - 0.5) * 0.7 * avScalpD;
        vec3 avScalpUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        vec3 avScalpT = avScalpUp - normal * dot(avScalpUp, normal);
        float avScalpTl = length(avScalpT);
        avatarStrand = mix(avatarStrand, avScalpT / max(avScalpTl, 1e-3), step(0.001, avScalpD));
        float avScalpPeak = max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 0.04));
        avatarHairTint = mix(avatarHairTint, diffuseColor.rgb / avScalpPeak * 0.8, step(0.001, avScalpD));
        avatarHairGloss = max(avatarHairGloss, avScalpD * 0.32 * smoothstep(0.1, 0.45, avScalpTl) * (0.55 + 0.9 * avCurl));
      }
      // Eyeballs: a wet, glossy cornea (the bulb and the room reflect in it), no skin scatter.
      roughnessFactor = mix(roughnessFactor, 0.07, vAvatarEye);
      avatarWrap *= 1.0 - vAvatarEye;
      // The sclera is not paper white: a little darker overall, and in the shadow of the upper
      // lid (the top of the eyeball, facing up, sits under it).
      {
        vec3 avEyeUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        float avLid = smoothstep(-0.05, 0.6, dot(normal, avEyeUp));
        diffuseColor.rgb *= mix(1.0, 0.8 * (1.0 - 0.45 * avLid), vAvatarEye);
      }
      // Scalp under the hair is painted hair, not skin: matte (an oily skin highlight on its
      // big flat polygons read as bright angular patches under the overhead bulb), no scatter.
      roughnessFactor = mix(roughnessFactor, 0.95, vAvatarScalp);
      avatarWrap *= 1.0 - 0.8 * vAvatarScalp;
      avatarSkinLobe = (1.0 - vAvatarEye) * (1.0 - vAvatarScalp);
    } else if (avRole > 3.5) {
      // ---- body: one texture for clothes and the bare hands/arms/neck ----
      // Skin is picked per pixel by its colour (warm, moderately saturated), so the hands
      // get the same scatter, fill and sheen as the face, and the clothes stay cloth.
      vec3 avC = diffuseColor.rgb;
      float avMax = max(avC.r, max(avC.g, avC.b));
      float avMin = min(avC.r, min(avC.g, avC.b));
      float avSat = (avMax - avMin) / max(avMax, 1e-3);
      float avWarm = step(avC.b, avC.g) * step(avC.g, avC.r);
      avatarSkinMask = avWarm * smoothstep(0.12, 0.26, avSat) * (1.0 - smoothstep(0.72, 0.88, avSat)) * smoothstep(0.03, 0.1, avMax);
      avatarWrap = mix(vec3(${CLOTH_WRAP.toFixed(3)}), ${vec3Literal(SKIN_WRAP)}, avatarSkinMask) * uAvatarSurface.y;
      avatarSkinLobe = avatarSkinMask;
      diffuseColor.rgb *= mix(vec3(1.0), uAvatarSkinTone, avatarSkinMask);
      roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.66, avatarSkinMask);
      if (uAvatarDye.w > 0.0) {
        // Suit dye: the dark, cool cloth (not skin, metal, white shirts or warm dark hands) takes the
        // player's colour, scaled by the texture's own brightness so its wrinkles stay as shade.
        float avL = dot(avC, vec3(0.2126, 0.7152, 0.0722));
        float avWarmth = (avC.r - avC.b) / max(avMax, 1e-3);
        float avDyeMask = uAvatarDye.w * (1.0 - avatarSkinMask) * (1.0 - metalnessFactor)
          * (1.0 - smoothstep(0.045, 0.1, avL)) * (1.0 - smoothstep(0.3, 0.55, avWarmth));
        diffuseColor.rgb = mix(diffuseColor.rgb, uAvatarDye.rgb * min(pow(avL / 0.0105, 0.7), 2.2), avDyeMask);
      }
      if (uAvatarFinish.x > 0.0) roughnessFactor = mix(roughnessFactor, clamp(roughnessFactor * uAvatarFinish.x, 0.3, 1.0), (1.0 - avatarSkinMask) * (1.0 - metalnessFactor));
      if (uAvatarDetail.y > 0.0) {
        // Clothes in the body texture (not skin, not metal trim): a fine twill relief
        // (~1.1 mm threads) on the plane the cloth faces most, faded out by its own
        // screen footprint so it only reads up close and never shimmers.
        float avCloth = (1.0 - avatarSkinMask) * (1.0 - metalnessFactor);
        vec3 avFN = abs(normalize(vFabricN + vec3(1e-5)));
        vec3 avU = avFN.x > max(avFN.y, avFN.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
        vec3 avV = avFN.y > max(avFN.x, avFN.z) ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
        const float avWeaveF = 900.0;
        vec2 avC = vec2(dot(avP, avU), dot(avP, avV)) * avWeaveF;
        float avWeaveFine = 1.0 - smoothstep(0.15, 0.45, length(fwidth(avC)));
        float avTw = cos(6.2832 * (avC.x + avC.y)) * 4.712;
        vec2 avDh = vec2(avTw, avTw + cos(12.566 * avC.y) * 3.1416);
        vec3 avWG = (avU * avDh.x + avV * avDh.y) * (avWeaveF * 0.000018 * uAvatarDetail.y * avCloth * avWeaveFine);
        normal = avatarBump(normal, avWG, avP);
        diffuseColor.rgb *= 1.0 + sin(6.2832 * (avC.x + avC.y)) * 0.035 * uAvatarDetail.y * avCloth * avWeaveFine;
      }
      if (uAvatarDetail.w > 0.0) {
        // (Players round 3) Seated cloth detail: the weave above fades out at the seat. A soft nap
        // (~1.7 cm patches of lighter and glossier pile) and thread slubs along the warp keep the
        // cloth from reading as a flat dyed sheet.
        float avNapM = (1.0 - avatarSkinMask) * (1.0 - metalnessFactor) * uAvatarDetail.w;
        vec4 avNap = fabricNoiseD(avP * 60.0 + 1.3);
        float avSlubFine = 1.0 - smoothstep(0.3, 0.85, length(fwidth(avP * 220.0)));
        float avSlub = mix(0.5, fabricNoise(avP * vec3(220.0, 38.0, 220.0) + 4.4), avSlubFine);
        diffuseColor.rgb *= 1.0 + ((avNap.x - 0.5) * 0.08 + (avSlub - 0.5) * 0.1) * avNapM;
        roughnessFactor = clamp(roughnessFactor * (1.0 - (avNap.x - 0.5) * 0.3 * avNapM), 0.25, 1.0);
        normal = avatarBump(normal, avNap.yzw * (60.0 * 0.00022 * avNapM), avP);
      }
    } else if (avRole > 1.5) {
      // ---- hair ----
      #ifdef DOUBLE_SIDED
        // Hair cards carry normals combed out from the scalp (avatarRigAdapter): a card seen from
        // behind must keep that outward normal, not the flipped back-face one (dark patches).
        normal *= faceDirection;
      #endif
      avatarWrap = vec3(0.28, 0.22, 0.18) * uAvatarSurface.y;
      #ifdef USE_MAP
        // Textured hair already has its strands: only a hint of extra variation.
        const float avHairVar = 0.3;
      #else
        const float avHairVar = 1.0;
      #endif
      // Strands hang along gravity: long thin streaks in the bind-pose frame.
      float avSf = 1.0 - smoothstep(0.3, 0.9, length(fwidth(avP * 520.0)));
      float avS = fabricNoise(avP * vec3(520.0, 16.0, 520.0)) * 0.65 + fabricNoise(avP * vec3(1500.0, 40.0, 1500.0) + 2.0) * 0.35;
      float avClump = fabricNoise(avP * vec3(90.0, 6.0, 90.0));
      diffuseColor.rgb *= 1.0 + ((avS - 0.5) * 0.55 * avSf + (avClump - 0.5) * 0.25) * avHairVar;
      vec3 avUpV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
      vec3 avT = avUpV - normal * dot(avUpV, normal);
      float avTl = length(avT);
      avatarStrand = avT / max(avTl, 1e-3);
      float avPeak = max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 0.04));
      avatarHairTint = diffuseColor.rgb / avPeak * mix(0.45, 1.0, smoothstep(0.03, 0.4, avPeak));
      avatarHairGloss = smoothstep(0.1, 0.45, avTl) * mix(0.55, 1.35, mix(0.5, avS, avSf)) * uAvatarSurface.z;
      #ifdef USE_MAP
        // Textured hair cards are big flat quads: a strong highlight lights whole cards up as
        // flat bright shards. Keep a faint sheen only, and a matte GGX lobe.
        avatarHairGloss *= 0.3;
        roughnessFactor = max(roughnessFactor, 0.9);
        avatarWrap *= 0.5;
      #endif
      if (uAvatarDetail.w > 0.0) {
        // (Players round 3) Hair cards read as one helmet: break them into clumps (~1.5 cm wide,
        // longer along the fall) and tufts with darker gaps, and let the sheen sit on the clumps only,
        // so the highlight breaks up instead of lighting whole cards.
        float avClumpN = fabricNoise(avP * vec3(68.0, 15.0, 68.0) + 5.0);
        float avTuft = fabricNoise(avP * vec3(240.0, 45.0, 240.0) + 1.3);
        float avTuftFine = 1.0 - smoothstep(0.3, 0.85, length(fwidth(avP * 240.0)));
        float avLump = avClumpN * (0.75 + 0.5 * mix(0.5, avTuft, avTuftFine));
        diffuseColor.rgb *= mix(1.0, 0.68 + 0.62 * avLump, uAvatarDetail.w);
        avatarHairGloss += uAvatarDetail.w * 0.5 * smoothstep(0.38, 0.8, avLump) * smoothstep(0.1, 0.45, avTl) * uAvatarSurface.z;
      }
    } else {
      avatarWrap = vec3(${CLOTH_WRAP.toFixed(3)}) * uAvatarSurface.y;
    }
  }
`

/**
 * Round 5 face light (see AVATAR_LIGHT): felt bounce, lamp rim, eyeball lift and catchlight strengths.
 * Kept in the shader as constants: an extra scene light would relink every lit program.
 */
export const FACE_LIGHT = { bounce: 0.3, rim: 0.5, eye: 0.13, glint: 1.4 }

/** After the lights: fuzzy-cloth sheen, retro-reflective tape, a faint skin fuzz at grazing angles. */
const AVATAR_LIGHT = /* glsl */ `
  {
    vec3 avIrr = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) / max(diffuseColor.rgb, vec3(0.02));
    float avFacing = saturate(dot(normal, geometryViewDir));
    if (uFabricD.x > 0.5) {
      float avSheen = max(0.0, uFabricC.z - 0.75) * 0.5;
      outgoingLight += diffuseColor.rgb * avIrr * pow(1.0 - avFacing, 2.5) * avSheen;
      if (uFabricD.y > 0.0) outgoingLight += diffuseColor.rgb * pow(avFacing, 3.0) * uFabricD.y * (0.2 + 0.8 * min(1.0, dot(avIrr, vec3(0.333))));
    }
    // Realistic players' clothes (body texture, not skin or metal): a soft fabric sheen at grazing angles.
    if (uAvatarDetail.z > 0.0) outgoingLight += diffuseColor.rgb * avIrr * pow(1.0 - avFacing, 2.5) * uAvatarDetail.z * (1.0 - avatarSkinMask) * (1.0 - metalnessFactor);
    // Realistic players' clothes: a lamp-coloured rim on edges that face up, not scaled by the
    // (near-black) albedo alone, so dark suits keep a silhouette against the dark room.
    if (uAvatarFinish.y > 0.0) {
      float avRimC = pow(1.0 - avFacing, 3.0) * saturate(normal.y * 0.6 + 0.55);
      outgoingLight += vec3(1.0, 0.8, 0.58) * (0.035 + diffuseColor.rgb * 0.9) * avRimC * uAvatarFinish.y * (1.0 - avatarSkinMask) * (1.0 - metalnessFactor);
    }
    if (uAvatarSurface.x > 0.5 && uAvatarSurface.x < 1.5) outgoingLight += diffuseColor.rgb * avIrr * pow(1.0 - avFacing, 3.0) * 0.16 * (1.0 - vAvatarScalp);
    // Realistic faces: an oily glint where the skin turns up toward a lamp above the viewer
    // (forehead, nose bridge, cheekbones, top lip), and a little shade on the planes that face
    // down (under the brows, nose and jaw), so the face reads as a form, not a flat mask.
    if (uAvatarFinish.z + uAvatarFinish.w > 0.0 && uAvatarSurface.x > 0.5 && uAvatarSurface.x < 1.5) {
      float avFaceSkin = (1.0 - vAvatarEye) * (1.0 - vAvatarScalp);
      vec3 avUpView = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
      float avDown = smoothstep(0.05, 0.75, -dot(normal, avUpView));
      outgoingLight *= 1.0 - uAvatarFinish.w * avDown * avFaceSkin;
      vec3 avRefl = reflect(-geometryViewDir, normal);
      // (not the crown: painted short hair on top of the head would read as a bald shine)
      float avCrown = 1.0 - smoothstep(0.5, 0.8, dot(normal, avUpView));
      float avOil = pow(saturate(dot(avRefl, normalize(avUpView * 0.8 + vec3(0.0, 0.0, 0.6)))), 22.0) * avCrown;
      float avLit = 0.35 + 0.65 * saturate(dot(avIrr, vec3(0.333)));
      outgoingLight += vec3(1.0, 0.9, 0.78) * avOil * avLit * uAvatarFinish.z * avFaceSkin;
    }
    // Face light that does not depend on the room's lamps (view space, so it reads from every seat):
    // a warm bounce off the lit felt from below and in front, a lamp-coloured rim on the edges that
    // face up, a lift on the eyeballs and a small catchlight so the eyes look wet and alive.
    float avSkinAll = max(step(0.5, uAvatarSurface.x) * step(uAvatarSurface.x, 1.5), avatarSkinMask) * (1.0 - vAvatarScalp);
    if (avSkinAll > 0.0) {
      float avBounce = saturate(dot(normal, vec3(0.0, -0.5, 0.866)) * 0.7 + 0.3);
      outgoingLight += diffuseColor.rgb * vec3(1.0, 0.86, 0.7) * (avBounce * avBounce * ${FACE_LIGHT.bounce.toFixed(3)}) * avSkinAll * (1.0 - vAvatarEye);
      float avRim = pow(1.0 - avFacing, 2.5) * saturate(normal.y * 0.7 + 0.5);
      outgoingLight += diffuseColor.rgb * vec3(1.0, 0.78, 0.52) * (avRim * ${FACE_LIGHT.rim.toFixed(3)}) * avSkinAll * (1.0 - vAvatarEye);
      outgoingLight += diffuseColor.rgb * ${FACE_LIGHT.eye.toFixed(3)} * vAvatarEye;
      float avGlint = pow(saturate(dot(normal, vec3(-0.3, 0.52, 0.8))), 70.0);
      outgoingLight += vec3(1.0, 0.95, 0.86) * avGlint * ${FACE_LIGHT.glint.toFixed(3)} * vAvatarEye;
    }
  }
`

const DIRECT_DIFFUSE_LINE = 'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseContribution );'
const DIRECT_SPECULAR_LINE = 'reflectedLight.directSpecular += irradiance * BRDF_GGX_Multiscatter( directLight.direction, geometryViewDir, geometryNormal, material );'
let patchedPhysicalLights: string | null = null

/**
 * three's physical direct-light chunk with a wrapped (per-channel) diffuse term
 * and the hair highlight. Falls back to the stock chunk if three's text changed.
 */
function getPatchedPhysicalLights() {
  if (patchedPhysicalLights !== null) return patchedPhysicalLights
  const stock = THREE.ShaderChunk.lights_physical_pars_fragment ?? ''
  if (!stock.includes(DIRECT_DIFFUSE_LINE) || !stock.includes(DIRECT_SPECULAR_LINE)) {
    patchedPhysicalLights = '#include <lights_physical_pars_fragment>'
    return patchedPhysicalLights
  }
  patchedPhysicalLights = stock
    .replace(
      DIRECT_DIFFUSE_LINE,
      `vec3 avatarDiffuseIrradiance = irradiance;
	if ( avatarWrap.x + avatarWrap.y + avatarWrap.z > 0.0 ) {
		avatarDiffuseIrradiance = saturate( ( vec3( dot( geometryNormal, directLight.direction ) ) + avatarWrap ) / ( 1.0 + avatarWrap ) ) * avatarSkinLight( directLight.color );
	}
	reflectedLight.directDiffuse += avatarDiffuseIrradiance * BRDF_Lambert( material.diffuseContribution );`
    )
    .replace(
      DIRECT_SPECULAR_LINE,
      `if ( avatarSkinLobe > 0.0 ) {
		// Skin: a tight and a broad lobe (oily sheen over a soft spread), a little dimmer than
		// a single plastic-like lobe, lit by the hue-stable light.
		PhysicalMaterial avatarBroad = material;
		avatarBroad.roughness = min( 1.0, material.roughness * 1.8 + 0.1 );
		vec3 avatarSpecIrradiance = saturate( dot( geometryNormal, directLight.direction ) ) * avatarSkinLight( directLight.color );
		vec3 avatarTight = BRDF_GGX_Multiscatter( directLight.direction, geometryViewDir, geometryNormal, material );
		vec3 avatarSoft = BRDF_GGX_Multiscatter( directLight.direction, geometryViewDir, geometryNormal, avatarBroad );
		reflectedLight.directSpecular += avatarSpecIrradiance * mix( avatarTight, avatarSoft, 0.65 * avatarSkinLobe ) * ( 1.0 - 0.25 * avatarSkinLobe );
	} else {
		${DIRECT_SPECULAR_LINE}
	}
	if ( avatarHairGloss > 0.0 ) reflectedLight.directSpecular += directLight.color * avatarHairSpecular( directLight.direction, geometryViewDir, geometryNormal );`
    )
  return patchedPhysicalLights
}

const AVATAR_PROGRAM_KEY = 'avatar-surface-pbr-v9'

const MAP_SAMPLE_LINE = 'vec4 sampledDiffuseColor = texture2D( map, vMapUv );'
let biasedMapChunk: string | null = null

/**
 * three's colour-map chunk sampling with the material's LOD bias (uAvatarDetail.x).
 * A bias of 0 is the stock sample. Falls back to the stock chunk if three's text changed.
 */
function getBiasedMapChunk() {
  if (biasedMapChunk !== null) return biasedMapChunk
  const stock = THREE.ShaderChunk.map_fragment ?? ''
  biasedMapChunk = stock.includes(MAP_SAMPLE_LINE)
    ? stock.replace(MAP_SAMPLE_LINE, 'vec4 sampledDiffuseColor = texture2D( map, vMapUv, uAvatarDetail.x );')
    : '#include <map_fragment>'
  return biasedMapChunk
}

/**
 * The one shared avatar program: fabric pass, skin/hair pass, wrapped diffuse,
 * hair highlight and the indirect fill. Every avatar material uses this same
 * function and cache key and reads its own uniforms (`this` is the material).
 */
function avatarSurfaceLook(this: THREE.Material | undefined, shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, fabricUniformsFor(this))
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${FABRIC_VERTEX_PARS}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${FABRIC_VERTEX}`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FABRIC_FRAGMENT_PARS}`)
    .replace('#include <map_fragment>', getBiasedMapChunk())
  shader.fragmentShader = applyAvatarLightingPatch(shader.fragmentShader, `mix(uAvatarSurface.w, ${AVATAR_INDIRECT_FILL.skin.toFixed(2)}, avatarSkinMask) * (1.0 - 0.4 * vAvatarEye)`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FABRIC_SURFACE}\n${AVATAR_SURFACE}`)
    .replace('#include <opaque_fragment>', `${AVATAR_LIGHT}\n#include <opaque_fragment>`)
}

/**
 * The lighting half of the avatar look for any standard material's fragment
 * shader: the shared GLSL after <common>, the wrapped-diffuse / hair-highlight
 * light chunk, and the indirect fill (`fill`: a GLSL float expression).
 * The main() code sets `avatarWrap` (and hair globals) before the lights run.
 */
export function applyAvatarLightingPatch(fragmentShader: string, fill: string) {
  return fragmentShader
    .replace('#include <common>', `#include <common>\n${AVATAR_SHADING_GLSL}`)
    .replace('#include <lights_physical_pars_fragment>', getPatchedPhysicalLights())
    .replace(
      '#include <lights_fragment_maps>',
      `#include <lights_fragment_maps>
    #if defined( RE_IndirectDiffuse )
      irradiance *= ${fill};
      iblIrradiance *= ${fill};
      // Skin keeps its hue in the green room bounce (no teal fringe on dark skin).
      irradiance = avatarSkinLight( irradiance );
      iblIrradiance = avatarSkinLight( iblIrradiance );
    #endif
    #if defined( RE_IndirectSpecular )
      radiance *= mix(1.0, ${fill}, 0.6);
    #endif`
    )
}
const avatarSurfaceProgramKey = () => AVATAR_PROGRAM_KEY

/** Cloth and hard-surface characters for avatar materials. */
export type AvatarFabricKind =
  | 'none'
  | 'wool'
  | 'cotton'
  | 'jersey'
  | 'satin'
  | 'denim'
  | 'fleece'
  | 'knit'
  | 'leather'
  | 'suede'
  | 'canvas'
  | 'hivis'
  | 'tape'
  | 'plastic'
  | 'rubber'
  | 'felt'
  | 'straw'
  | 'metal'
  | 'acetate'

interface FabricPreset {
  /** weave type (0 none, 1 twill, 2 plain, 3 knit, 4 mesh, 5 leather grain, 6 fuzz), cycles per metre, weave contrast, mottle contrast */
  a: [number, number, number, number]
  /** drape folds, joint creases, hem darkening, stitch strength */
  b: [number, number, number, number]
  /** highlight strength, gloss (0 broad .. 1 tight), rim multiplier, ridge wear */
  c: [number, number, number, number]
  /** retro-reflective facing glow, metal, long slub mottle */
  d?: [number, number, number]
  /** highlight tint toward the cloth colour, hard-plastic colour depth */
  e?: [number, number]
  stitch?: [number, number, number]
}

/** Physical roughness and metalness per fabric (the GGX lobe replaces the old painted highlight). */
const FABRIC_PBR: Record<Exclude<AvatarFabricKind, 'none'>, [number, number]> = {
  wool: [0.86, 0],
  cotton: [0.82, 0],
  jersey: [0.84, 0],
  satin: [0.36, 0],
  denim: [0.8, 0],
  fleece: [0.92, 0],
  knit: [0.9, 0],
  leather: [0.46, 0],
  suede: [0.88, 0],
  canvas: [0.8, 0],
  hivis: [0.62, 0],
  tape: [0.34, 0],
  plastic: [0.3, 0],
  rubber: [0.72, 0],
  felt: [0.93, 0],
  straw: [0.74, 0],
  metal: [0.3, 1],
  acetate: [0.22, 0],
}

const FABRIC_PRESETS: Record<Exclude<AvatarFabricKind, 'none'>, FabricPreset> = {
  wool: { a: [1, 900, 0.1, 0.05], b: [0.7, 0.8, 0.3, 0.15], c: [0, 0, 0.8, 0] },
  cotton: { a: [2, 760, 0.045, 0.03], b: [0.9, 1.0, 0.25, 0.12], c: [0, 0, 0.7, 0] },
  jersey: { a: [3, 520, 0.07, 0.04], b: [1.0, 1.0, 0.3, 0.1], c: [0, 0, 0.9, 0] },
  satin: { a: [0, 1, 0, 0.02], b: [0.6, 0.6, 0.2, 0], c: [0.6, 0.35, 1.2, 0], e: [0.5, 0] },
  denim: { a: [1, 430, 0.22, 0.2], b: [0.7, 1.1, 0.4, 0.9], c: [0, 0, 0.6, 0.4], d: [0, 0, 1], stitch: [0.62, 0.42, 0.16] },
  fleece: { a: [3, 380, 0.07, 0.07], b: [1.1, 1.1, 0.3, 0.1], c: [0, 0, 1.45, 0] },
  knit: { a: [3, 170, 0.22, 0.1], b: [0.3, 0.3, 0.2, 0], c: [0, 0, 1.3, 0] },
  leather: { a: [5, 240, 0.12, 0.06], b: [0.45, 1.1, 0.3, 0.5], c: [0.4, 0.75, 0.9, 0.12], e: [0.75, 0] },
  suede: { a: [6, 520, 0.1, 0.12], b: [0.5, 0.9, 0.3, 0.4], c: [0.06, 0.1, 1.35, 0.25] },
  canvas: { a: [2, 600, 0.05, 0.06], b: [0.65, 0.9, 0.3, 0.2], c: [0, 0, 0.6, 0.12] },
  hivis: { a: [4, 520, 0.16, 0.03], b: [0.5, 0.7, 0.15, 0.3], c: [0.18, 0.4, 0.8, 0] },
  tape: { a: [0, 1, 0, 0.02], b: [0.3, 0.4, 0.1, 0], c: [0.55, 0.5, 0.8, 0], d: [0.55, 0, 0] },
  plastic: { a: [0, 1, 0, 0.02], b: [0, 0, 0.2, 0], c: [1.1, 0.8, 0.55, 0], e: [0, 0.35] },
  rubber: { a: [0, 1, 0, 0.04], b: [0, 0.3, 0.2, 0], c: [0.12, 0.2, 0.7, 0] },
  felt: { a: [6, 700, 0.07, 0.1], b: [0.2, 0.25, 0.25, 0], c: [0.04, 0.05, 1.4, 0] },
  straw: { a: [2, 150, 0.3, 0.12], b: [0.1, 0.1, 0.2, 0.3], c: [0.1, 0.2, 0.8, 0] },
  metal: { a: [0, 1, 0, 0.02], b: [0, 0, 0, 0], c: [1.0, 0.9, 1.2, 0], d: [0, 1, 0] },
  acetate: { a: [0, 1, 0, 0.02], b: [0, 0, 0, 0], c: [0.9, 0.92, 1.0, 0], e: [0, 0.2] },
}

interface FabricUniforms {
  uFabricA: { value: THREE.Vector4 }
  uFabricB: { value: THREE.Vector4 }
  uFabricC: { value: THREE.Vector4 }
  uFabricD: { value: THREE.Vector4 }
  uFabricE: { value: THREE.Vector4 }
  uFabricStitch: { value: THREE.Color }
  uFabricFrame: { value: THREE.Matrix4 }
  uAvatarSurface: { value: THREE.Vector4 }
  uAvatarSkinTone: { value: THREE.Vector3 }
  uAvatarDetail: { value: THREE.Vector4 }
  uAvatarDye: { value: THREE.Vector4 }
  uAvatarFinish: { value: THREE.Vector4 }
}

const fabricUniforms = new WeakMap<THREE.Material, FabricUniforms>()
const FABRIC_KIND_KEY = 'avatarFabric'
const FABRIC_FRAME_KEY = 'avatarFabricFrame'

function writeFabricUniforms(uniforms: FabricUniforms, kind: AvatarFabricKind, frame: ArrayLike<number> | null) {
  if (kind === 'none') {
    uniforms.uFabricD.value.set(0, 0, 0, 0)
    uniforms.uFabricE.value.set(0, 0, 0, 0)
  } else {
    const preset = FABRIC_PRESETS[kind]
    uniforms.uFabricA.value.fromArray(preset.a)
    uniforms.uFabricB.value.fromArray(preset.b)
    uniforms.uFabricC.value.fromArray(preset.c)
    const d = preset.d ?? [0, 0, 0]
    uniforms.uFabricD.value.set(1, d[0], d[1], d[2])
    const e = preset.e ?? [0, 0]
    uniforms.uFabricE.value.set(e[0], e[1], 0, 0)
    if (preset.stitch) uniforms.uFabricStitch.value.setRGB(preset.stitch[0], preset.stitch[1], preset.stitch[2], THREE.SRGBColorSpace)
    else uniforms.uFabricStitch.value.setRGB(0, 0, 0)
  }
  if (frame) uniforms.uFabricFrame.value.fromArray(frame)
}

/** uAvatarSurface per role: role id, wrap scale, micro-detail (pores / hair gloss), indirect fill. */
function writeSurfaceUniform(uniforms: FabricUniforms, role: AvatarSurfaceRole) {
  const value = uniforms.uAvatarSurface.value
  if (role === 'skin') value.set(1, 1, 1, AVATAR_INDIRECT_FILL.skin)
  else if (role === 'hair') value.set(2, 1, 1, AVATAR_INDIRECT_FILL.hair)
  else if (role === 'lips') value.set(3, 1, 0, AVATAR_INDIRECT_FILL.skin)
  else if (role === 'body') value.set(4, 1, 0, AVATAR_INDIRECT_FILL.cloth)
  else value.set(0, 1, 0, AVATAR_INDIRECT_FILL.cloth)
}

function roleOf(material: THREE.Material): AvatarSurfaceRole {
  const role = material.userData[ROLE_KEY] as AvatarSurfaceRole | undefined
  return role === 'skin' || role === 'hair' || role === 'lips' || role === 'body' ? role : 'cloth'
}

/** The per-material fabric uniforms (created from userData, so material clones keep their cloth). */
function fabricUniformsFor(material: THREE.Material | undefined): FabricUniforms | Record<string, never> {
  if (!material) return {}
  let uniforms = fabricUniforms.get(material)
  if (!uniforms) {
    uniforms = {
      uFabricA: { value: new THREE.Vector4() },
      uFabricB: { value: new THREE.Vector4() },
      uFabricC: { value: new THREE.Vector4() },
      uFabricD: { value: new THREE.Vector4() },
      uFabricE: { value: new THREE.Vector4() },
      uFabricStitch: { value: new THREE.Color(0, 0, 0) },
      uFabricFrame: { value: new THREE.Matrix4() },
      uAvatarSurface: { value: new THREE.Vector4() },
      uAvatarSkinTone: { value: new THREE.Vector3(1, 1, 1) },
      uAvatarDetail: { value: new THREE.Vector4(0, 0, 0, 0) },
      uAvatarDye: { value: new THREE.Vector4(0, 0, 0, 0) },
      uAvatarFinish: { value: new THREE.Vector4(0, 0, 0, 0) },
    }
    const kind = (material.userData[FABRIC_KIND_KEY] as AvatarFabricKind | undefined) ?? 'none'
    const frame = material.userData[FABRIC_FRAME_KEY] as number[] | undefined
    writeFabricUniforms(uniforms, kind in FABRIC_PRESETS ? kind : 'none', frame ?? null)
    writeSurfaceUniform(uniforms, roleOf(material))
    const tone = material.userData[SKIN_TONE_KEY] as number[] | undefined
    if (tone) uniforms.uAvatarSkinTone.value.fromArray(tone)
    const detail = material.userData[DETAIL_KEY] as number[] | undefined
    if (detail) uniforms.uAvatarDetail.value.fromArray(detail)
    const dye = material.userData[DYE_KEY] as number[] | undefined
    if (dye) uniforms.uAvatarDye.value.fromArray(dye)
    const finish = material.userData[FINISH_KEY] as number[] | undefined
    if (finish) uniforms.uAvatarFinish.value.fromArray(finish)
    fabricUniforms.set(material, uniforms)
  }
  return uniforms
}

/**
 * Gives an avatar material its cloth character (pattern uniforms plus physical
 * roughness/metalness). `frame` maps the mesh's bind space (or, for unskinned
 * accessories, geometry space) to metres. Safe to call after the material has
 * compiled: the live uniforms update.
 */
export function setAvatarFabric(material: THREE.Material, kind: AvatarFabricKind, frame?: THREE.Matrix4) {
  material.userData[FABRIC_KIND_KEY] = kind
  if (frame) material.userData[FABRIC_FRAME_KEY] = frame.toArray()
  const standard = material as THREE.MeshStandardMaterial
  if (kind !== 'none' && standard.isMeshStandardMaterial && roleOf(material) === 'cloth') {
    const [roughness, metalness] = FABRIC_PBR[kind]
    standard.roughness = roughness
    standard.metalness = metalness
  }
  const live = fabricUniforms.get(material)
  if (live) writeFabricUniforms(live, kind, frame ? frame.elements : null)
}

/** Only the bind-space frame (metres) for skin and hair detail, without touching the fabric kind. */
function setAvatarFrame(material: THREE.Material, frame: THREE.Matrix4) {
  material.userData[FABRIC_FRAME_KEY] = frame.toArray()
  const live = fabricUniforms.get(material)
  if (live) live.uFabricFrame.value.copy(frame)
}

const SKIN_TONE_KEY = 'avatarSkinTone'
const DETAIL_KEY = 'avatarDetail'
const DYE_KEY = 'avatarDye'
const FINISH_KEY = 'avatarFinish'

/**
 * The realistic players' extra sharpness, per surface role: [colour-map LOD bias,
 * cloth weave relief, cloth sheen, seated mid-scale detail (skin relief and oil, scalp curls,
 * hair clumps, cloth nap; players round 3)]. Seated heads are only ~35 to 45 px tall
 * at 900p, so trilinear filtering sampled the face 3 or more mips down and it read
 * soft; a small negative bias keeps one more level of brows, stubble and eye rims.
 * Hair keeps 0 (a sharper alpha map breaks the strands into crawling dots).
 * Everything else (stylised rigs, Lady Luck, accessories) stays at zero: the old look.
 */
export const REALISTIC_AVATAR_DETAIL: Partial<Record<AvatarSurfaceRole, readonly [number, number, number, number]>> = {
  skin: [-0.6, 0, 0, 1],
  lips: [-0.6, 0, 0, 0],
  body: [-0.45, 1, 0.32, 1],
  hair: [0, 0, 0, 1],
}

/** Sets a material's uAvatarDetail (see REALISTIC_AVATAR_DETAIL); live uniforms update. */
export function setAvatarDetail(material: THREE.Material, detail: readonly [number, number, number, number]) {
  material.userData[DETAIL_KEY] = [...detail]
  const live = fabricUniforms.get(material)
  if (live) live.uAvatarDetail.value.fromArray(detail)
}

/**
 * Realistic faces (the head texture, role skin): [unused, unused, oil glint on the planes that turn
 * up to the lamp, shade on the planes that face down]. Seated, the baked face texture read flat.
 */
export const REALISTIC_FACE_FINISH = [0, 0, 0.15, 0.16] as const

/** Sets a material's uAvatarDye (linear rgb + strength) and uAvatarFinish; live uniforms update. */
export function setAvatarFinish(
  material: THREE.Material,
  finish: readonly [number, number, number, number],
  dye: readonly [number, number, number, number] = [0, 0, 0, 0]
) {
  material.userData[FINISH_KEY] = [...finish]
  material.userData[DYE_KEY] = [...dye]
  const live = fabricUniforms.get(material)
  if (live) {
    live.uAvatarFinish.value.fromArray(finish)
    live.uAvatarDye.value.fromArray(dye)
  }
}

/** The body role's bare-skin tone multiplier (linear RGB), see ROCKETBOX_BODY_SKIN_TONE. */
export function setAvatarSkinTone(material: THREE.Material, tone: readonly [number, number, number]) {
  material.userData[SKIN_TONE_KEY] = [...tone]
  const live = fabricUniforms.get(material)
  if (live) live.uAvatarSkinTone.value.fromArray(tone)
}

/** Marks a material as skin, lips, hair or cloth (the default) and sets its physical response. */
export function setAvatarSurfaceRole(material: THREE.Material, role: AvatarSurfaceRole) {
  material.userData[ROLE_KEY] = role
  const standard = material as THREE.MeshStandardMaterial
  if (standard.isMeshStandardMaterial) {
    if (role === 'skin' || role === 'lips') {
      standard.roughness = role === 'lips' ? 0.42 : SKIN_ROUGHNESS
      standard.metalness = 0
    } else if (role === 'hair') {
      standard.roughness = HAIR_ROUGHNESS
      standard.metalness = 0
    }
  }
  const live = fabricUniforms.get(material)
  if (live) writeSurfaceUniform(live, role)
}

/** True for materials in the shared avatar look (also after clone(): userData is copied). */
export function isAvatarSurfaceMaterial(material: THREE.Material): material is AvatarSurfaceMaterial {
  return Boolean(material.userData[LOOK_KEY]) && Boolean((material as THREE.MeshStandardMaterial).isMeshStandardMaterial)
}

/** Converts a material to the shared avatar look (also re-applies it to clones, which drop the hook). */
export function applyAvatarToonLook(material: THREE.Material) {
  if (!(material as THREE.MeshStandardMaterial).isMeshStandardMaterial) return
  material.userData[LOOK_KEY] = true
  material.onBeforeCompile = avatarSurfaceLook
  material.customProgramCacheKey = avatarSurfaceProgramKey
  material.needsUpdate = true
}
/** Same as applyAvatarToonLook (the name predates the physical look). */
export const applyAvatarSurfaceLook = applyAvatarToonLook

/**
 * A material in the shared avatar look for procedural accessories (hats,
 * glasses frames, jackets, hair caps, mouths) so they shade like the bodies
 * they sit on. Metals are real metals (the scene's environment map reflects).
 */
export function createAvatarToonMaterial(
  color: THREE.ColorRepresentation,
  options: { metallic?: boolean; fabric?: AvatarFabricKind; role?: AvatarSurfaceRole } = {}
): AvatarSurfaceMaterial {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0 })
  if (options.metallic) {
    material.metalness = 1
    material.roughness = 0.32
  }
  if (options.role) setAvatarSurfaceRole(material, options.role)
  if (options.fabric) setAvatarFabric(material, options.fabric)
  applyAvatarToonLook(material)
  return material
}
/** Same as createAvatarToonMaterial (the name predates the physical look). */
export const createAvatarSurfaceMaterial = createAvatarToonMaterial

/** The GLB material as a physical avatar material; any maps it carries are kept (textured rigs). */
function toSurfaceMaterial(source: THREE.Material) {
  const standard = source as THREE.MeshStandardMaterial
  const material = new THREE.MeshStandardMaterial({
    name: source.name,
    color: standard.color ? standard.color.clone() : new THREE.Color('#ffffff'),
    map: standard.map ?? null,
    normalMap: standard.normalMap ?? null,
    roughnessMap: standard.roughnessMap ?? null,
    metalnessMap: standard.metalnessMap ?? null,
    aoMap: standard.aoMap ?? null,
    alphaMap: standard.alphaMap ?? null,
    alphaTest: source.alphaTest,
    // Alpha-tested cards (hair, lashes): with MSAA the cut edge becomes coverage, so strands
    // fade out softly instead of ending in hard, flat shards (no blending, so no sorting).
    alphaToCoverage: source.alphaTest > 0,
    // Textured rigs: the roughness map is the authored value (its factor is kept, usually 1).
    roughness: standard.roughnessMap ? standard.roughness : 0.8,
    metalness: standard.metalnessMap ? standard.metalness : 0,
    transparent: source.transparent,
    opacity: source.opacity,
    side: source.side,
  })
  if (standard.normalScale) material.normalScale.copy(standard.normalScale)
  material.depthWrite = source.depthWrite
  if (standard.emissiveMap) material.emissiveMap = standard.emissiveMap
  if (standard.emissive) material.emissive.copy(standard.emissive)
  applyAvatarToonLook(material)
  return material
}

/** Realistic hair: alpha cut-off of the depth-writing core and of the blended fringe over it. */
const HAIR_CORE_CUTOFF = 0.5
const HAIR_FRINGE_CUTOFF = 0.15

/** Outline thickness as a fraction of each mesh's bounding radius (rigs use different units). */
const OUTLINE_WIDTH_RATIO = 0.0075
/** Outline budget per avatar (each hull re-skins its mesh every frame). */
const MAX_OUTLINES_PER_AVATAR = 0
const OUTLINE_MIN_VERTICES = 400
/** Skinned parts smaller than this skip the shadow pass. */
const SHADOW_MIN_VERTICES = 300

function createOutlineMaterial(width: number) {
  const material = new THREE.MeshBasicMaterial({
    color: '#120a07',
    side: THREE.BackSide,
    transparent: false,
  })
  material.name = 'avatar-ink-outline'
  material.onBeforeCompile = shader => {
    shader.uniforms.outlineWidth = { value: width }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float outlineWidth;')
      .replace(
        '#include <skinning_vertex>',
        '#include <skinning_vertex>\n  float outlineNormalLength = length(objectNormal);\n  if (outlineNormalLength > 1e-4) transformed += (objectNormal / outlineNormalLength) * outlineWidth;'
      )
  }
  // Every outline shares one program even though materials are per seat.
  return material
}

/** Per-player colouring for the shared GLB bodies. */
export interface AvatarLook {
  /** sRGB hex from the avatar profile (also used by the HUD swatch). */
  skinColor?: string
  /** Stable per-player seed string (player id). */
  seed?: string
  /** The profile's jacket colour key (see REALISTIC_SUIT_DYES): a realistic player's suit colour. */
  jacketColor?: string
  /** The table seat the player sits in: picks a suit colour no neighbour shares (no jacketColor). */
  seat?: number
}

// Outfit palettes, hair colours and dye sets live in avatarWardrobe (pure data, unit tested).

function detectOutfitFamily(model: THREE.Object3D) {
  let family: string | null = null
  model.traverse(object => {
    if (family || !(object as THREE.Mesh).isMesh) return
    const match = /^(Suit|Casual2|Casual|Worker|Punk|Adventurer)_/.exec(object.name)
    if (match) family = match[1]!
  })
  return family as string | null
}

/** Recolours the converted toon materials for this player (skin, hair, outfit). */
function applyLook(model: THREE.Object3D, materials: Iterable<AvatarSurfaceMaterial>, look: AvatarLook) {
  const seed = hashString(look.seed ?? '')
  const family = detectOutfitFamily(model)
  const palette = pickOutfitPalette(family, seed, look.skinColor)
  const hairPick = pickHairColor(family, seed, look.skinColor)
  const hair = new THREE.Color(hairPick.main)
  const accent = hairPick.accent ? new THREE.Color(hairPick.accent) : null
  const skin = look.skinColor ? new THREE.Color(look.skinColor) : null
  // Physical skin keeps the profile tone (a hint more saturation: the wrap and
  // fill wash a little colour out); the toon look used to darken it as well.
  if (skin) skin.offsetHSL(0, 0.03, 0)

  for (const material of materials) {
    // Textured rigs carry their own albedo: recolouring would tint the texture.
    if (material.map) continue
    const name = material.name
    if (skin && /^skin$/i.test(name)) material.color.copy(skin)
    else if (skin && /^skin_darker$/i.test(name)) material.color.copy(skin).multiplyScalar(0.84)
    else if (/^(hair|moustache)$/i.test(name) || (family === 'Punk' && /^red(_dark)?$/i.test(name))) {
      material.color.copy(hair)
      // The punk's sideburns and goatee take the dye set's accent (default: a deeper shade of the crest).
      if (/^red_dark$/i.test(name)) {
        if (accent) material.color.copy(accent)
        else material.color.multiplyScalar(0.72)
      }
      // Highlights and root shade are baked as vertex colours (see bakeHairShading); lift the base to match.
      if (/^(hair|red)$/i.test(name) && hairHighlights(seed)) {
        material.vertexColors = true
        material.color.multiplyScalar(HAIR_SHADING_LIFT)
      }
    } else if (palette[name]) material.color.set(palette[name]!)
    else if (/^black$/i.test(name)) material.color.set('#22222a')
    else if (/^grey$/i.test(name)) material.color.set('#3a3a44')
  }
}

/**
 * Collar, cuff and front-edge trim without touching the shader: every open cloth border (the
 * `fabricEdge` data baked for the fabric pass) is a lighter band in vertex colours, the rest of the
 * garment sits at TRIM_BODY_LEVEL and its material colour is lifted by the inverse, so the body keeps
 * its palette colour while collars, cuffs and lapel edges read about a third lighter.
 */
export const AVATAR_TRIM_BODY_LEVEL = 0.72
const TRIM_KINDS = new Set<AvatarFabricKind>(['wool', 'cotton', 'jersey', 'satin', 'fleece', 'knit', 'leather', 'suede', 'canvas'])

function bakeTrimColors(geometry: THREE.BufferGeometry) {
  if (geometry.userData.trimBaked) return
  geometry.userData.trimBaked = true
  const edge = geometry.getAttribute('fabricEdge')
  const count = geometry.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let index = 0; index < count; index += 1) {
    const e = edge ? edge.getX(index) : 0
    // fabricEdge.x is 1 on the border and fades to 0 over 6 cm: keep the outer ~3 cm.
    const t = THREE.MathUtils.smoothstep(e, 0.42, 0.72)
    const value = AVATAR_TRIM_BODY_LEVEL + (1 - AVATAR_TRIM_BODY_LEVEL) * t
    colors[index * 3] = value
    colors[index * 3 + 1] = value
    colors[index * 3 + 2] = value
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
}

/** Turns trim on for this player's garments (see clothTrim): off for pale cloth, where lighter does not show. */
function applyClothTrim(materials: Iterable<AvatarSurfaceMaterial>, seed: number) {
  for (const material of materials) {
    const kind = material.userData[FABRIC_KIND_KEY] as AvatarFabricKind | undefined
    if (!kind || !TRIM_KINDS.has(kind) || !clothTrim(seed, material.name)) continue
    const luma = material.color.r * 0.2126 + material.color.g * 0.7152 + material.color.b * 0.0722
    if (luma > 0.42) continue
    material.vertexColors = true
    material.color.multiplyScalar(1 / AVATAR_TRIM_BODY_LEVEL)
    material.needsUpdate = true
  }
}

/** Mean of the baked hair shading (see bakeHairShading), so a shaded head averages the chosen colour. */
const HAIR_SHADING_LIFT = 1.08

/**
 * Bakes a root-to-tip gradient and soft lighter streaks into a hair mesh's vertex
 * colours (once per shared template geometry; per-player hair dye is the material
 * colour, and players without highlights leave `vertexColors` off). Roots at the
 * crown run darker, tips and some strands lighter, so flat dye reads as hair.
 */
function bakeHairShading(mesh: THREE.SkinnedMesh) {
  const geometry = mesh.geometry
  if (geometry.userData.hairShaded) return
  geometry.userData.hairShaded = true
  const position = geometry.getAttribute('position')
  const bones = mesh.skeleton.bones
  const head = bones.find(bone => /^head$/i.test(bone.name))
  const hips = bones.find(bone => /^hips$/i.test(bone.name))
  const up = new THREE.Vector3(0, 1, 0)
  if (head && hips) {
    const world = (bone: THREE.Bone) => new THREE.Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[bones.indexOf(bone)]!.clone().invert())
    up.copy(world(head)).sub(world(hips)).normalize()
  }
  const point = new THREE.Vector3()
  const heights = new Float32Array(position.count)
  let low = Infinity
  let high = -Infinity
  let cx = 0
  let cz = 0
  for (let index = 0; index < position.count; index += 1) {
    point.fromBufferAttribute(position, index).applyMatrix4(mesh.bindMatrix)
    heights[index] = point.dot(up)
    low = Math.min(low, heights[index]!)
    high = Math.max(high, heights[index]!)
    cx += point.x
    cz += point.z
  }
  cx /= position.count
  cz /= position.count
  const colors = new Float32Array(position.count * 3)
  const span = Math.max(high - low, 1e-9)
  for (let index = 0; index < position.count; index += 1) {
    point.fromBufferAttribute(position, index).applyMatrix4(mesh.bindMatrix)
    const t = (heights[index]! - low) / span
    // Strand id from the angle around the head and the height band: soft blocks of lighter hair.
    const angle = Math.atan2(point.z - cz, point.x - cx)
    const strand = Math.floor((angle / (Math.PI * 2) + 0.5) * 14) * 7 + Math.floor(t * 4)
    const streak = ((Math.sin(strand * 12.9898) * 43758.5453) % 1 + 1) % 1 < 0.28 ? 1 : 0
    const gradient = 0.82 + 0.3 * (1 - t) ** 0.9
    const value = gradient + streak * 0.17
    colors[index * 3] = value
    colors[index * 3 + 1] = value * (1 - streak * 0.03)
    colors[index * 3 + 2] = value * (1 - streak * 0.06)
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
}

const SMOOTH_CREASE_COS = Math.cos(THREE.MathUtils.degToRad(62))
const outlineGeometries = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>()

function groupByPosition(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute('position')
  const groups = new Map<string, number[]>()
  for (let index = 0; index < position.count; index += 1) {
    const key = `${Math.round(position.getX(index) * 1e4)},${Math.round(position.getY(index) * 1e4)},${Math.round(position.getZ(index) * 1e4)}`
    const list = groups.get(key)
    if (list) list.push(index)
    else groups.set(key, [index])
  }
  return groups
}

/**
 * The low-poly GLBs ship flat per-face normals, which the toon ramp turns into
 * a patchwork of facets. Average normals across coincident vertices within a
 * crease angle so curved surfaces shade as one form while hat brims, collars
 * and shoe soles keep a crisp edge. Runs once per shared template geometry.
 */
function smoothTemplateNormals(geometry: THREE.BufferGeometry) {
  if (geometry.userData.toonSmoothed) return
  geometry.userData.toonSmoothed = true
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined
  if (!normal) return
  const source = new Float32Array(normal.count * 3)
  for (let index = 0; index < normal.count; index += 1) {
    source[index * 3] = normal.getX(index)
    source[index * 3 + 1] = normal.getY(index)
    source[index * 3 + 2] = normal.getZ(index)
  }
  const result = new Float32Array(source)
  for (const members of groupByPosition(geometry).values()) {
    if (members.length < 2) continue
    for (const a of members) {
      let x = 0
      let y = 0
      let z = 0
      for (const b of members) {
        const dot = source[a * 3]! * source[b * 3]! + source[a * 3 + 1]! * source[b * 3 + 1]! + source[a * 3 + 2]! * source[b * 3 + 2]!
        if (dot < SMOOTH_CREASE_COS) continue
        x += source[b * 3]!
        y += source[b * 3 + 1]!
        z += source[b * 3 + 2]!
      }
      const length = Math.hypot(x, y, z) || 1
      result[a * 3] = x / length
      result[a * 3 + 1] = y / length
      result[a * 3 + 2] = z / length
    }
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(result, 3))
}

/**
 * Outline hulls need one normal per position (fully averaged) or the hull
 * splits into shards along every hard edge. Shares every other attribute with
 * the source geometry so no skinning data is duplicated on the GPU.
 */
function getOutlineGeometry(geometry: THREE.BufferGeometry) {
  const cached = outlineGeometries.get(geometry)
  if (cached) return cached
  const outline = new THREE.BufferGeometry()
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if (name !== 'normal') outline.setAttribute(name, attribute)
  }
  outline.setIndex(geometry.index)
  for (const group of geometry.groups) outline.addGroup(group.start, group.count, group.materialIndex)
  const normal = geometry.getAttribute('normal')
  const averaged = new Float32Array(normal.count * 3)
  for (const members of groupByPosition(geometry).values()) {
    let x = 0
    let y = 0
    let z = 0
    for (const index of members) {
      x += normal.getX(index)
      y += normal.getY(index)
      z += normal.getZ(index)
    }
    const length = Math.hypot(x, y, z) || 1
    for (const index of members) {
      averaged[index * 3] = x / length
      averaged[index * 3 + 1] = y / length
      averaged[index * 3 + 2] = z / length
    }
  }
  outline.setAttribute('normal', new THREE.BufferAttribute(averaged, 3))
  geometry.computeBoundingSphere()
  outline.boundingSphere = geometry.boundingSphere
  outline.boundingBox = geometry.boundingBox
  outlineGeometries.set(geometry, outline)
  return outline
}

/**
 * What each GLB material is made of, per outfit family. Keys are the GLB
 * material names; `feet`, `head` and `pack` override by mesh (shoes, the
 * worker's hard hat and the adventurer's backpack share names with clothes).
 */
const FABRIC_BY_FAMILY: Record<string, { body: Record<string, AvatarFabricKind>; feet?: Record<string, AvatarFabricKind>; head?: Record<string, AvatarFabricKind>; pack?: Record<string, AvatarFabricKind> }> = {
  Suit: {
    body: { Suit: 'wool', White: 'cotton', Tie: 'satin', Black: 'leather' },
  },
  Casual2: {
    body: { LightBrown: 'jersey', LightBlue: 'denim' },
    feet: { White: 'rubber', Red_Dark: 'canvas' },
  },
  Casual: {
    body: { Purple: 'fleece', LightBlue: 'denim' },
    feet: { White: 'rubber', Purple: 'canvas' },
  },
  Worker: {
    body: { Worker_Vest: 'hivis', Worker_Yellow: 'tape', LightBrown: 'cotton', Brown: 'canvas', Brown2: 'leather' },
    feet: { Black: 'rubber', Grey: 'leather' },
    head: { Worker_Yellow: 'plastic' },
  },
  Punk: {
    body: { Black: 'leather', White: 'jersey', LightBlue: 'denim', Earrings: 'metal' },
    feet: { Black: 'leather' },
  },
  Adventurer: {
    body: { Green: 'canvas', LightGreen: 'canvas', Brown: 'canvas', Brown2: 'leather', Gold: 'metal' },
    feet: { Black: 'rubber', Grey: 'suede' },
    pack: { Brown: 'leather', LightGreen: 'canvas', Green: 'canvas', Gold: 'metal' },
  },
}

/** Avatar parts receive the key light's shadow map (hat brims on faces) when true; off to avoid shadow acne. */
export const AVATAR_RECEIVE_SHADOWS = false

/**
 * The one place a rig's material names map to surface roles (skin, hair, cloth).
 * Quaternius names today; a textured rig adds its own names here.
 */
export function avatarSurfaceRoleFor(family: string | null, materialName: string, meshName = ''): AvatarSurfaceRole {
  if (/^skin(_darker)?$/i.test(materialName) || /(^|_)(body|head)?_?skin$/i.test(materialName)) return 'skin'
  if (/^(hair|moustache|mustache|beard|eyebrows?)$/i.test(materialName)) return 'hair'
  // Rocketbox: the head texture is the face (skin); hair, brows and lashes are alpha cards.
  if (/^head$/i.test(materialName)) return 'skin'
  if (/^hair_opacity$/i.test(materialName)) return 'hair'
  // Rocketbox body texture: clothes plus the bare hands, arms and neck (skin masked per pixel).
  if (/^body$/i.test(materialName)) return 'body'
  if (family === 'Punk' && /head/i.test(meshName) && /^red(_dark)?$/i.test(materialName)) return 'hair'
  return 'cloth'
}

function fabricKindFor(family: string | null, materialName: string, meshName: string): AvatarFabricKind {
  if (!family) return 'none'
  const table = FABRIC_BY_FAMILY[family]
  if (!table) return 'none'
  const part = /feet|foot/i.test(meshName) ? table.feet : /head/i.test(meshName) ? table.head : /backpack/i.test(meshName) ? table.pack : undefined
  if (part) return part[materialName] ?? (/head/i.test(meshName) ? 'none' : table.body[materialName] ?? 'none')
  if (/head/i.test(meshName)) return 'none'
  return table.body[materialName] ?? 'none'
}

/** Crease strength by the pair of bones a vertex is split between (sanitized Quaternius names). */
function creaseWeightFor(a: string, b: string) {
  const pair = [a, b].sort().join('|')
  if (/UpperArm/.test(pair) && /LowerArm/.test(pair)) return 1
  if (/LowerLeg/.test(pair) && /UpperLeg/.test(pair)) return 0.9
  if (/UpperLeg/.test(pair) && /Hips|Abdomen/.test(pair)) return 0.7
  if (/Shoulder/.test(pair) && /UpperArm/.test(pair)) return 0.55
  if (/Wrist/.test(pair) && /LowerArm/.test(pair)) return 0.45
  if (/Abdomen/.test(pair) && /Hips/.test(pair)) return 0.65
  if (/Torso/.test(pair) && /Abdomen/.test(pair)) return 0.5
  // Upper torso: the chest barely creases, and rings there read as streaks by the collar.
  if (/Chest/.test(pair) && /Torso/.test(pair)) return 0.04
  if (/Shoulder/.test(pair) && /Chest/.test(pair)) return 0.04
  return 0
}

/**
 * Bind space -> metres, Y up, hips at the origin, from the skeleton's bind
 * pose (robust to how the GLB was exported, scaled or quantized).
 */
function computeFabricFrame(meshes: readonly THREE.SkinnedMesh[]) {
  const frame = new THREE.Matrix4()
  const mesh = meshes[0]
  if (!mesh) return frame
  const bones = mesh.skeleton.bones
  const bindWorld = (index: number) => new THREE.Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[index]!.clone().invert())
  const hipsIndex = bones.findIndex(bone => /^hips$/i.test(bone.name))
  const headIndex = bones.findIndex(bone => /^head$/i.test(bone.name))
  const hips = hipsIndex >= 0 ? bindWorld(hipsIndex) : new THREE.Vector3()
  const up = headIndex >= 0 && hipsIndex >= 0 ? bindWorld(headIndex).sub(hips).normalize() : new THREE.Vector3(0, 1, 0)
  // Height along `up` over every skinned vertex, in bind space.
  let low = Infinity
  let high = -Infinity
  const point = new THREE.Vector3()
  for (const skinned of meshes) {
    const position = skinned.geometry.getAttribute('position')
    for (let index = 0; index < position.count; index += 7) {
      point.fromBufferAttribute(position, index).applyMatrix4(skinned.bindMatrix)
      const h = point.dot(up)
      if (h < low) low = h
      if (h > high) high = h
    }
  }
  const height = high > low ? high - low : 1
  const scale = 1.8 / height
  const rotation = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(0, 1, 0)))
  frame.makeScale(scale, scale, scale).multiply(rotation).multiply(new THREE.Matrix4().makeTranslation(-hips.x, -hips.y, -hips.z))
  return frame
}

const FABRIC_EDGE_RANGE = 0.06

/**
 * Bakes the two fabric attributes into a shared template geometry (once):
 * `fabricEdge.x` = 1 at the cloth piece's open border (cuff, collar, hem)
 * fading to 0 at FABRIC_EDGE_RANGE metres along the surface; `fabricJoint` =
 * the bend axis between the two bones a vertex is split across, scaled by how
 * evenly it is split and how much that joint creases.
 */
/** Cloth vertices of a whole model in the fabric frame, bucketed for "is this edge covered?" tests. */
interface ClothPointIndex {
  cells: Map<string, Array<{ x: number; y: number; z: number; owner: THREE.BufferGeometry }>>
  size: number
}

const COVER_RADIUS = 0.03

function buildClothPointIndex(meshes: readonly THREE.SkinnedMesh[], frame: THREE.Matrix4): ClothPointIndex {
  const index: ClothPointIndex = { cells: new Map(), size: COVER_RADIUS }
  const point = new THREE.Vector3()
  for (const mesh of meshes) {
    const toFabric = frame.clone().multiply(mesh.bindMatrix)
    const position = mesh.geometry.getAttribute('position')
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      point.fromBufferAttribute(position, vertex).applyMatrix4(toFabric)
      const key = `${Math.floor(point.x / index.size)},${Math.floor(point.y / index.size)},${Math.floor(point.z / index.size)}`
      let cell = index.cells.get(key)
      if (!cell) index.cells.set(key, (cell = []))
      cell.push({ x: point.x, y: point.y, z: point.z, owner: mesh.geometry })
    }
  }
  return index
}

/**
 * An open edge tucked under another cloth piece (a shirt edge inside a
 * jacket) is not a visible hem: true when another piece lies within reach on
 * the outside of the surface (along its normal) at that point.
 */
function isEdgeCovered(index: ClothPointIndex | null, owner: THREE.BufferGeometry, x: number, y: number, z: number, nx: number, ny: number, nz: number) {
  if (!index) return false
  const cx = Math.floor(x / index.size)
  const cy = Math.floor(y / index.size)
  const cz = Math.floor(z / index.size)
  for (let ix = cx - 1; ix <= cx + 1; ix += 1) {
    for (let iy = cy - 1; iy <= cy + 1; iy += 1) {
      for (let iz = cz - 1; iz <= cz + 1; iz += 1) {
        const cell = index.cells.get(`${ix},${iy},${iz}`)
        if (!cell) continue
        for (const other of cell) {
          if (other.owner === owner) continue
          const dx = other.x - x
          const dy = other.y - y
          const dz = other.z - z
          const distance = Math.hypot(dx, dy, dz)
          if (distance > COVER_RADIUS) continue
          if (dx * nx + dy * ny + dz * nz > -0.004) return true
        }
      }
    }
  }
  return false
}

function bakeFabricAttributes(mesh: THREE.SkinnedMesh, frame: THREE.Matrix4, cover: ClothPointIndex | null = null) {
  const geometry = mesh.geometry
  if (geometry.userData.fabricBaked) return
  geometry.userData.fabricBaked = true
  const position = geometry.getAttribute('position')
  const count = position.count
  const fabricPoints = new Float32Array(count * 3)
  const toFabric = frame.clone().multiply(mesh.bindMatrix)
  const point = new THREE.Vector3()
  for (let index = 0; index < count; index += 1) {
    point.fromBufferAttribute(position, index).applyMatrix4(toFabric)
    fabricPoints[index * 3] = point.x
    fabricPoints[index * 3 + 1] = point.y
    fabricPoints[index * 3 + 2] = point.z
  }

  // Weld coincident vertices, then find the open border edges.
  const weldIds = new Int32Array(count)
  const welded = new Map<string, number>()
  for (let index = 0; index < count; index += 1) {
    const key = `${Math.round(fabricPoints[index * 3]! * 1e4)},${Math.round(fabricPoints[index * 3 + 1]! * 1e4)},${Math.round(fabricPoints[index * 3 + 2]! * 1e4)}`
    let id = welded.get(key)
    if (id === undefined) {
      id = welded.size
      welded.set(key, id)
    }
    weldIds[index] = id
  }
  const nodeCount = welded.size
  const nodePoint = new Float32Array(nodeCount * 3)
  const nodeNormal = new Float32Array(nodeCount * 3)
  const normalAttribute = geometry.getAttribute('normal')
  const normalMatrix = new THREE.Matrix3().setFromMatrix4(toFabric)
  const normal = new THREE.Vector3()
  for (let index = 0; index < count; index += 1) {
    const id = weldIds[index]!
    nodePoint[id * 3] = fabricPoints[index * 3]!
    nodePoint[id * 3 + 1] = fabricPoints[index * 3 + 1]!
    nodePoint[id * 3 + 2] = fabricPoints[index * 3 + 2]!
    if (normalAttribute) {
      normal.fromBufferAttribute(normalAttribute, index).applyMatrix3(normalMatrix)
      nodeNormal[id * 3] += normal.x
      nodeNormal[id * 3 + 1] += normal.y
      nodeNormal[id * 3 + 2] += normal.z
    }
  }
  const index = geometry.getIndex()
  const triangleCount = index ? index.count / 3 : count / 3
  const vertexAt = (i: number) => weldIds[index ? index.getX(i) : i]!
  const edgeUses = new Map<number, number>()
  const neighbours: number[][] = Array.from({ length: nodeCount }, () => [])
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    for (let corner = 0; corner < 3; corner += 1) {
      const a = vertexAt(triangle * 3 + corner)
      const b = vertexAt(triangle * 3 + ((corner + 1) % 3))
      if (a === b) continue
      const key = a < b ? a * nodeCount + b : b * nodeCount + a
      const uses = edgeUses.get(key) ?? 0
      edgeUses.set(key, uses + 1)
      if (uses === 0) {
        neighbours[a]!.push(b)
        neighbours[b]!.push(a)
      }
    }
  }
  // Multi-source shortest path from the border along the surface (small graphs: a simple heap).
  const distance = new Float32Array(nodeCount).fill(Infinity)
  const heap: Array<[number, number]> = []
  const push = (d: number, node: number) => {
    heap.push([d, node])
    let i = heap.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (heap[parent]![0] <= heap[i]![0]) break
      ;[heap[parent], heap[i]] = [heap[i]!, heap[parent]!]
      i = parent
    }
  }
  const pop = () => {
    const top = heap[0]!
    const last = heap.pop()!
    if (heap.length > 0) {
      heap[0] = last
      let i = 0
      for (;;) {
        const left = i * 2 + 1
        const right = left + 1
        let smallest = i
        if (left < heap.length && heap[left]![0] < heap[smallest]![0]) smallest = left
        if (right < heap.length && heap[right]![0] < heap[smallest]![0]) smallest = right
        if (smallest === i) break
        ;[heap[smallest], heap[i]] = [heap[i]!, heap[smallest]!]
        i = smallest
      }
    }
    return top
  }
  for (const [key, uses] of edgeUses) {
    if (uses !== 1) continue
    const a = Math.floor(key / nodeCount)
    const b = key % nodeCount
    for (const node of [a, b]) {
      const nx = nodeNormal[node * 3]!
      const ny = nodeNormal[node * 3 + 1]!
      const nz = nodeNormal[node * 3 + 2]!
      const length = Math.hypot(nx, ny, nz) || 1
      if (isEdgeCovered(cover, geometry, nodePoint[node * 3]!, nodePoint[node * 3 + 1]!, nodePoint[node * 3 + 2]!, nx / length, ny / length, nz / length)) continue
      if (distance[node] !== 0) {
        distance[node] = 0
        push(0, node)
      }
    }
  }
  while (heap.length > 0) {
    const [d, node] = pop()
    if (d > distance[node]! || d > FABRIC_EDGE_RANGE) continue
    for (const next of neighbours[node]!) {
      const step = Math.hypot(
        nodePoint[next * 3]! - nodePoint[node * 3]!,
        nodePoint[next * 3 + 1]! - nodePoint[node * 3 + 1]!,
        nodePoint[next * 3 + 2]! - nodePoint[node * 3 + 2]!
      )
      if (d + step < distance[next]!) {
        distance[next] = d + step
        push(d + step, next)
      }
    }
  }
  const edge = new Float32Array(count * 2)
  for (let vertex = 0; vertex < count; vertex += 1) {
    edge[vertex * 2] = Math.max(0, 1 - distance[weldIds[vertex]!]! / FABRIC_EDGE_RANGE)
  }
  geometry.setAttribute('fabricEdge', new THREE.BufferAttribute(edge, 2))

  // Joint creases from the two strongest skin weights.
  const joint = new Float32Array(count * 3)
  const skinIndex = geometry.getAttribute('skinIndex')
  const skinWeight = geometry.getAttribute('skinWeight')
  if (skinIndex && skinWeight) {
    const bones = mesh.skeleton.bones
    const bonePoints = mesh.skeleton.boneInverses.map(inverse => new THREE.Vector3().setFromMatrixPosition(inverse.clone().invert()).applyMatrix4(frame))
    const axis = new THREE.Vector3()
    for (let vertex = 0; vertex < count; vertex += 1) {
      let first = -1
      let second = -1
      let firstWeight = 0
      let secondWeight = 0
      for (let slot = 0; slot < 4; slot += 1) {
        const weight = skinWeight.getComponent(vertex, slot)
        const bone = skinIndex.getComponent(vertex, slot)
        if (weight > firstWeight) {
          second = first
          secondWeight = firstWeight
          first = bone
          firstWeight = weight
        } else if (weight > secondWeight) {
          second = bone
          secondWeight = weight
        }
      }
      if (first < 0 || second < 0 || firstWeight <= 0) continue
      const strength = creaseWeightFor(bones[first]?.name ?? '', bones[second]?.name ?? '')
      if (strength <= 0) continue
      // Consistent direction (lower bone index first) so neighbours interpolate cleanly.
      const [from, to] = first < second ? [first, second] : [second, first]
      axis.subVectors(bonePoints[to]!, bonePoints[from]!)
      if (axis.lengthSq() < 1e-10) continue
      axis.normalize().multiplyScalar((secondWeight / firstWeight) * strength)
      joint[vertex * 3] = axis.x
      joint[vertex * 3 + 1] = axis.y
      joint[vertex * 3 + 2] = axis.z
    }
  }
  geometry.setAttribute('fabricJoint', new THREE.BufferAttribute(joint, 3))
}

/**
 * Cloth character for the procedural accessories (hats, glasses, jacket
 * overrides), called once they are built. The accessory groups are named
 * `avatar-hat-<style>`, `avatar-glasses-<style>` and `avatar-jacket-<style>-*`.
 */
export function applyAvatarAccessoryFabrics(set: { groups: readonly THREE.Object3D[]; materials: readonly THREE.Material[] } | null | undefined) {
  if (!set) return
  let jacketStyle = ''
  const accessoryMaterials = new Set<THREE.Material>()
  for (const group of set.groups) {
    group.traverse(object => {
      const match = /^avatar-(hat|glasses|jacket)-([a-z]+)/.exec(object.name)
      if (!match) return
      const [, part, style] = match
      if (part === 'jacket') {
        // The group is visited before its child `avatar-jacket-accent`: keep the first (the style).
        if (!jacketStyle && style !== 'accent') jacketStyle = style!
        return
      }
      // Materials by how much of the piece they cover: the biggest is the body of the hat.
      const coverage = new Map<THREE.Material, number>()
      const onTorus = new Set<THREE.Material>()
      let radius = 0
      object.traverse(child => {
        const mesh = child as THREE.Mesh
        if (!mesh.isMesh || Array.isArray(mesh.material)) return
        const material = mesh.material
        if (!isAvatarSurfaceMaterial(material)) return
        coverage.set(material, (coverage.get(material) ?? 0) + mesh.geometry.getAttribute('position').count)
        if ((mesh.geometry as THREE.BufferGeometry).type === 'TorusGeometry') onTorus.add(material)
        mesh.geometry.computeBoundingSphere()
        radius = Math.max(radius, (mesh.geometry.boundingSphere?.radius ?? 0) + mesh.position.length())
      })
      if (coverage.size === 0) return
      // Geometry units -> metres (hats span ~0.34 m, glasses ~0.2 m).
      const toMetres = radius > 0 ? (part === 'hat' ? 0.17 : 0.1) / radius : 1
      const frame = new THREE.Matrix4().makeScale(toMetres, toMetres, toMetres)
      const ranked = [...coverage.entries()].sort((a, b) => b[1] - a[1]).map(([material]) => material)
      ranked.forEach((material, rank) => {
        let kind: AvatarFabricKind = 'none'
        if (part === 'glasses') kind = style === 'aviator' ? 'metal' : 'acetate'
        else if (style === 'fedora') kind = rank === 0 ? 'felt' : 'satin'
        else if (style === 'cowboy') kind = rank === 0 ? 'suede' : 'leather'
        else if (style === 'beanie') kind = onTorus.has(material) ? 'felt' : 'knit'
        else if (style === 'visor') kind = rank === 0 ? 'plastic' : 'jersey'
        else if (style === 'crown') kind = 'metal'
        else kind = 'felt'
        setAvatarFabric(material, kind, frame)
        accessoryMaterials.add(material)
      })
    })
  }
  // Rigged jacket overrides are clones of the body's own cloth materials.
  if (jacketStyle && jacketStyle !== 'none') {
    const kind: AvatarFabricKind | null = jacketStyle === 'leather' ? 'leather' : jacketStyle === 'tuxedo' || jacketStyle === 'smoking' ? 'wool' : jacketStyle === 'western' ? 'suede' : jacketStyle === 'varsity' ? 'wool' : null
    if (kind) {
      for (const material of set.materials) {
        if (material.userData[FABRIC_KIND_KEY] && material.userData[FABRIC_KIND_KEY] !== 'none' && !accessoryMaterials.has(material)) setAvatarFabric(material, kind)
      }
    }
  }
}

export interface StylizedAvatar {
  materials: THREE.Material[]
  outlineMeshes: THREE.Object3D[]
  eyeMaterials: AvatarSurfaceMaterial[]
  eyeColors: THREE.Color[]
  skinColor: THREE.Color | null
  /** Realistic players: the dyed body materials and the look they were dyed for (see updateRealisticSuitSeat). */
  suit?: { materials: THREE.Material[]; look: AvatarLook }
}

/**
 * Converts every mesh in the rig to toon shading and adds an ink outline to
 * skinned meshes. Returns the new per-instance materials (the originals are
 * disposed) plus the eye materials used for blinking.
 */
export function stylizeAvatar(
  model: THREE.Object3D,
  previous: readonly THREE.Material[],
  look: AvatarLook = {}
): StylizedAvatar {
  // One toon material per source material and cloth kind (the worker's hard
  // hat and vest tape share a GLB material but not a fabric).
  const converted = new Map<string, AvatarSurfaceMaterial>()
  const outlineMeshes: THREE.Object3D[] = []
  const skinnedMeshes: THREE.SkinnedMesh[] = []
  const clothMeshes: THREE.SkinnedMesh[] = []
  const family = detectOutfitFamily(model)

  model.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    let cloth = false
    const convert = (material: THREE.Material) => {
      const kind = fabricKindFor(family, material.name, mesh.name)
      if (kind !== 'none') cloth = true
      const key = `${material.uuid}:${kind}`
      let toon = converted.get(key)
      if (!toon) {
        toon = toSurfaceMaterial(material)
        const role = avatarSurfaceRoleFor(family, material.name, mesh.name)
        if (role !== 'cloth') setAvatarSurfaceRole(toon, role)
        setAvatarFabric(toon, kind)
        converted.set(key, toon)
      }
      return toon
    }
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material)
    smoothTemplateNormals(mesh.geometry)
    // Self-shadowing stays off (AVATAR_RECEIVE_SHADOWS): the key light's soft
    // shadow map breaks skin and cloth into dithered acne at this texel size.
    mesh.receiveShadow = AVATAR_RECEIVE_SHADOWS
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      skinnedMeshes.push(mesh as THREE.SkinnedMesh)
      if (cloth) clothMeshes.push(mesh as THREE.SkinnedMesh)
    }
  })
  applyLook(model, converted.values(), look)
  for (const mesh of skinnedMeshes) {
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    if (material && (material as AvatarSurfaceMaterial).vertexColors && /^(hair|red)$/i.test(material.name)) bakeHairShading(mesh)
  }
  // Realistic bodies: the bare skin of the body texture toned to the face (set by the loader).
  const skinTone = model.userData.avatarSkinTone as [number, number, number] | undefined
  if (skinTone) {
    for (const material of converted.values()) if (roleOf(material) === 'body') setAvatarSkinTone(material, skinTone)
  }
  // Skin and hair detail live in the same bind-pose metre frame as the cloth.
  const bodyFrame = skinnedMeshes.length > 0 ? computeFabricFrame(skinnedMeshes) : null
  if (bodyFrame) {
    for (const material of converted.values()) {
      if (roleOf(material) !== 'cloth') setAvatarFrame(material, bodyFrame)
    }
  }
  if (clothMeshes.length > 0 && bodyFrame) {
    const frame = bodyFrame
    const cover = clothMeshes.some(mesh => !mesh.geometry.userData.fabricBaked) ? buildClothPointIndex(clothMeshes, frame) : null
    for (const mesh of clothMeshes) bakeFabricAttributes(mesh, frame, cover)
    for (const mesh of clothMeshes) bakeTrimColors(mesh.geometry)
    applyClothTrim(converted.values(), hashString(look.seed ?? ''))
    for (const material of converted.values()) {
      const kind = material.userData[FABRIC_KIND_KEY] as AvatarFabricKind | undefined
      if (kind && kind !== 'none') setAvatarFabric(material, kind, frame)
    }
  }

  const outlineMaterials: THREE.Material[] = []
  // Perf: every outline is a second skinned draw. Legs/feet hide under the
  // table skirt and small parts (eyes, teeth, trims) read fine without ink, so
  // only the largest few shells (body, head, hair) get a hull.
  const vertexCountOf = (mesh: THREE.SkinnedMesh) => mesh.geometry.getAttribute('position').count
  const outlined = new Set(
    skinnedMeshes
      .filter(mesh => !/legs|feet|foot/i.test(mesh.name) && vertexCountOf(mesh) >= OUTLINE_MIN_VERTICES)
      .sort((a, b) => vertexCountOf(b) - vertexCountOf(a))
      .slice(0, MAX_OUTLINES_PER_AVATAR)
  )
  for (const mesh of skinnedMeshes) {
    // Shadow pass cost: hidden legs/feet and tiny parts never cast.
    if (/legs|feet|foot/i.test(mesh.name) || vertexCountOf(mesh) < SHADOW_MIN_VERTICES) mesh.castShadow = false
  }
  for (const mesh of skinnedMeshes) {
    if (!outlined.has(mesh)) continue
    mesh.geometry.computeBoundingSphere()
    const radius = mesh.geometry.boundingSphere?.radius ?? 1
    const outlineMaterial = createOutlineMaterial(radius * OUTLINE_WIDTH_RATIO)
    outlineMaterials.push(outlineMaterial)
    const outline = new THREE.SkinnedMesh(getOutlineGeometry(mesh.geometry), outlineMaterial)
    outline.name = `${mesh.name}-outline`
    outline.bind(mesh.skeleton, mesh.bindMatrix)
    outline.frustumCulled = false
    outline.castShadow = false
    outline.receiveShadow = false
    outline.renderOrder = mesh.renderOrder
    outline.position.copy(mesh.position)
    outline.quaternion.copy(mesh.quaternion)
    outline.scale.copy(mesh.scale)
    mesh.parent?.add(outline)
    outlineMeshes.push(outline)
  }

  const suitMaterials: THREE.Material[] = []
  if (isRealisticAvatarRig(model)) {
    for (const material of converted.values()) {
      const detail = REALISTIC_AVATAR_DETAIL[roleOf(material)]
      if (detail && material.map) setAvatarDetail(material, detail)
    }
    // Per-player suits (the four bodies all ship near-black cloth) and face form.
    for (const material of converted.values()) {
      if (!material.map) continue
      const role = roleOf(material)
      if (role === 'body') suitMaterials.push(material)
      else if (role === 'skin') setAvatarFinish(material, REALISTIC_FACE_FINISH)
    }
    applyRealisticSuit(suitMaterials, look)
    // The same body in two seats is two people: a darker or lighter skin, face and hands together.
    if (look.seed) {
      const shift = pickRealisticSkinShift(hashString(look.seed))
      for (const material of converted.values()) {
        const role = roleOf(material)
        if (role === 'skin' || role === 'lips') material.color.multiply(new THREE.Color(...shift))
        else if (role === 'body') {
          const tone = skinTone ?? [1, 1, 1]
          setAvatarSkinTone(material, [tone[0] * shift[0], tone[1] * shift[1], tone[2] * shift[2]])
        }
      }
    }
  }

  // Realistic hair: the alpha-tested core (writes depth, casts shadows) cut a little harder, and a
  // blended fringe pass over it for the soft strand ends (no hard, flat card edges).
  const fringeMaterials: THREE.Material[] = []
  if (isRealisticAvatarRig(model)) {
    for (const mesh of skinnedMeshes) {
      const material = mesh.material
      if (Array.isArray(material) || roleOf(material) !== 'hair' || material.alphaTest <= 0) continue
      material.alphaTest = HAIR_CORE_CUTOFF
      const fringeMaterial = material.clone()
      applyAvatarToonLook(fringeMaterial)
      fringeMaterial.transparent = true
      fringeMaterial.depthWrite = false
      fringeMaterial.alphaTest = HAIR_FRINGE_CUTOFF
      fringeMaterial.alphaToCoverage = false
      fringeMaterials.push(fringeMaterial)
      const fringe = new THREE.SkinnedMesh(mesh.geometry, fringeMaterial)
      fringe.name = `${mesh.name}-fringe`
      fringe.bind(mesh.skeleton, mesh.bindMatrix)
      fringe.position.copy(mesh.position)
      fringe.quaternion.copy(mesh.quaternion)
      fringe.scale.copy(mesh.scale)
      fringe.frustumCulled = false
      fringe.castShadow = false
      fringe.receiveShadow = false
      // Same blink and expression shapes as the core (one influences array, written once).
      if (mesh.morphTargetInfluences) fringe.morphTargetInfluences = mesh.morphTargetInfluences
      fringe.morphTargetDictionary = undefined
      mesh.parent?.add(fringe)
    }
  }

  previous.forEach(material => material.dispose())

  const materials = [...converted.values(), ...outlineMaterials, ...fringeMaterials]
  const eyeMaterials = [...converted.values()].filter(material => /^eye$/i.test(material.name))
  const skin = [...converted.values()].find(material => /^skin$/i.test(material.name))
  return {
    materials,
    outlineMeshes,
    eyeMaterials,
    eyeColors: eyeMaterials.map(material => material.color.clone()),
    skinColor: skin ? skin.color.clone() : null,
    suit: suitMaterials.length > 0 ? { materials: suitMaterials, look: { ...look } } : undefined,
  }
}

/**
 * Dyes a realistic player's body cloth (see pickRealisticSuit). The profile's default jacket colour
 * counts as no pick, so a table of players who never opened the wardrobe is not all one colour.
 */
function applyRealisticSuit(materials: readonly THREE.Material[], look: AvatarLook) {
  const picked = look.jacketColor && look.jacketColor !== DEFAULT_PLAYER_AVATAR_CUSTOMIZATION.jacketColor ? look.jacketColor : null
  const suit = pickRealisticSuit(hashString(look.seed ?? ''), picked, look.seat)
  const dye = new THREE.Color(suit.dye)
  const detail = REALISTIC_AVATAR_DETAIL.body!
  for (const material of materials) {
    setAvatarFinish(material, [suit.finish.roughness, suit.finish.rim, 0, 0], [dye.r, dye.g, dye.b, 1])
    setAvatarDetail(material, [detail[0], detail[1], suit.finish.sheen, detail[3]])
  }
}

/**
 * The seat's suit colour follows the seat (visual seats shift when players join, leave or the hero
 * sits down): re-dyes live uniforms only, so every seat keeps a colour no other seat has.
 */
export function updateRealisticSuitSeat(style: StylizedAvatar | null | undefined, seat: number) {
  if (!style?.suit || style.suit.look.seat === seat) return
  style.suit.look.seat = seat
  applyRealisticSuit(style.suit.materials, style.suit.look)
}

/** Closes the eyes (eye colour → skin colour) for `closed` in 0..1. */
export function applyBlink(style: StylizedAvatar, closed: number) {
  if (!style.skinColor) return
  style.eyeMaterials.forEach((material, index) => {
    const open = style.eyeColors[index]
    if (open) material.color.copy(open).lerp(style.skinColor!, closed)
  })
}

/** A natural blink schedule: quick double-blinks now and then. */
export function getBlinkAmount(time: number, seed: number) {
  const period = 3.4 + seed * 2.2
  const phase = (time + seed * 17) % period
  const blink = (start: number) => {
    const t = (phase - start) / 0.13
    return t >= 0 && t <= 1 ? Math.sin(t * Math.PI) : 0
  }
  return Math.max(blink(0), seed > 0.6 ? blink(0.22) : 0)
}
