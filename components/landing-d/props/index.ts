/**
 * Landing D props: realistic three.js props for the /dev/landing-d hero scene.
 * Plain TS factories, no React. Client only: call them in an effect, never at module scope.
 *
 * Every factory returns `{ object, dispose, ...extras }`. Add `object` to your scene and call
 * `dispose()` when you are done. Shared textures and geometry are ref-counted, so disposing
 * one chip stack never breaks another, and create -> dispose -> create (StrictMode) is safe.
 *
 * Units: METRES at real size. Y is up. Props that rest on the table sit on y = 0:
 *   createChipStack({ color, count, radius?, height?, messiness?, seed?, label? })
 *     -> { object: InstancedMesh, top, palette }  Base centre at the origin. 2 draws per stack.
 *        color: 'red' | 'blue' | 'green' | 'black' | 'white' | 'purple' | 'yellow' | 'orange'
 *        | 'pink' | any CSS colour | { body, stripe, ink, label }. Chip 39 x 3.4 mm.
 *   createCard({ rank, suit, faceUp, width?, bow?, layout?, fourColor? })
 *     -> { object: Group, width, length }  Lies on y = 0, long side along Z, print top toward -Z.
 *        rank 'A','K','Q','J','10'/'T','9'..'2'; suit 'spades' | 's' | '♠' (etc). 63 x 88 mm.
 *   createFeltSurface({ semiX?, semiZ?, color?, lineColor?, lineScale?, lineWidth?, centerText?, tuck? })
 *     -> { object: Mesh, semiX, semiZ }  Elliptical felt, top at y = 0, long axis on X.
 *        Default outline TABLE_SEMI_X x TABLE_SEMI_Z (2.4 m long, the game's table shape).
 *   createLeatherRail({ semiX?, semiZ?, width?, height?, color?, panelLength?, segments? })
 *     -> { object: Mesh, width, height }  Wraps the same ellipse as the felt (same defaults),
 *        rises RAIL_HEIGHT above y = 0. Stitched, puffed panels.
 *   createHangingLamp({ drop?, radius?, shadeColor?, lightColor?, intensity?, angle?, castShadow?, shadowMapSize? })
 *     -> { object: Group, light: SpotLight, bulb, bulbY, setLevel(0..1) }
 *        Origin = ceiling mount, hangs down -Y. One shadow-casting SpotLight (candela, decay 2)
 *        aims straight down; its target is a child of the lamp. Bulb and inner shade glow (HDR).
 *   createNeonSign({ text, color?, letterHeight?, tubeRadius?, intensity?, halo?, backing?, light?, lightIntensity?, lineSpacing? })
 *     -> { object: Group, light: PointLight | null, width, height, setLevel(0..1) }
 *        Real tube geometry (one merged mesh), back on z = 0 facing +Z, centred. '\n' = new line.
 *        A-Z, 0-9 and ! ? . , ' - : & $.
 *
 * Rendering expectations: set `scene.environment` (e.g. PMREM of RoomEnvironment) or the
 * clearcoat, sheen and metal look dead; use ACESFilmic tone mapping, sRGB output, and
 * renderer.shadowMap.enabled (PCFSoft). The neon tubes, bulb and lamp interior are HDR
 * (values above 1), so a bloom pass makes them glow; the neon halo works without one.
 * Chip stacks, cards, rail and lamp cast shadows; felt and rail receive them.
 * Scale the whole table group if you want the game's chunkier proportions.
 */
export { createChipStack, prepareChipMaps, CHIP_RADIUS, CHIP_HEIGHT, CHIP_PALETTES, resolveChipPalette } from './chipStack'
export type { ChipStackOptions, ChipStackProp, ChipColorName, ChipPalette } from './chipStack'
export { createCard, CARD_WIDTH, CARD_ASPECT } from './card'
export type { CardOptions, CardProp, CardRankInput, CardSuitInput } from './card'
export { createFeltSurface, TABLE_SEMI_X, TABLE_SEMI_Z } from './felt'
export type { FeltSurfaceOptions, FeltSurfaceProp } from './felt'
export { createLeatherRail, RAIL_WIDTH, RAIL_HEIGHT } from './leatherRail'
export type { LeatherRailOptions, LeatherRailProp } from './leatherRail'
export { createHangingLamp } from './hangingLamp'
export type { HangingLampOptions, HangingLampProp } from './hangingLamp'
export { createNeonSign } from './neonSign'
export type { NeonSignOptions, NeonSignProp } from './neonSign'
export type { Prop } from './shared'
