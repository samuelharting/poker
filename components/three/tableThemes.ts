/**
 * The 3D room's look: the basement home game. The owner kept this one room and
 * dropped the other themes, so there is no picker any more; the id plumbing
 * stays (one id) so a stored preference from an older build reads back safely.
 *
 * A theme is pure data (colours, light levels, texture recipes, which base-room
 * decor stays, which prop set to build). themeApply.ts turns the data into a
 * scene change in place over the base room DesktopPokerRoom3D builds, and
 * themeProps.ts builds the prop groups. Nothing here touches three.js or the
 * network: the PartyKit protocol is untouched.
 */

export type TableThemeId = 'basement'

export const TABLE_THEME_IDS: readonly TableThemeId[] = ['basement']
export const DEFAULT_TABLE_THEME: TableThemeId = 'basement'
/** What every player sees: the basement is the only room. */
export const INITIAL_TABLE_THEME: TableThemeId = 'basement'

/** localStorage key for the local player's choice. */
export const TABLE_THEME_STORAGE_KEY = 'poker-night:table-theme'

export function isTableThemeId(value: unknown): value is TableThemeId {
  return typeof value === 'string' && (TABLE_THEME_IDS as readonly string[]).includes(value)
}

/** Anything that is not a known theme id (including removed ones like 'rooftop') falls back to the basement. */
export function normalizeTableTheme(value: unknown): TableThemeId {
  return isTableThemeId(value) ? value : DEFAULT_TABLE_THEME
}

type StorageReader = Pick<Storage, 'getItem'>
type StorageWriter = Pick<Storage, 'setItem'>

function browserStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    // Blocked storage (private mode, policy) throws on access.
    return null
  }
}

/** Reads the saved theme. Never throws: bad or missing data gives the basement. */
export function readStoredTableTheme(storage: StorageReader | null = browserStorage()): TableThemeId {
  if (!storage) return INITIAL_TABLE_THEME
  try {
    const saved = storage.getItem(TABLE_THEME_STORAGE_KEY)
    return isTableThemeId(saved) ? saved : INITIAL_TABLE_THEME
  } catch {
    return INITIAL_TABLE_THEME
  }
}

/** Saves the theme. Returns false when storage refused (the choice still applies this session). */
export function writeStoredTableTheme(id: TableThemeId, storage: StorageWriter | null = browserStorage()): boolean {
  if (!storage) return false
  try {
    storage.setItem(TABLE_THEME_STORAGE_KEY, normalizeTableTheme(id))
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Theme data

export interface LightSpec {
  color: string
  intensity: number
}

export interface FillSpec {
  sky: string
  ground: string
  intensity: number
}

/** Printed felt colours. `rgb` strings are "r, g, b" so they can take any alpha. */
export interface FeltPalette {
  /** Radial pool, centre to edge. */
  pool: readonly [string, string, string]
  /** Betting line and pinstripe. */
  line: string
  /** Crest, suits and the table name. */
  accent: string
  /** Edge shade and card dish. */
  shade: string
  /** Soft light blotches in the cloth. */
  highlight: string
  /** Table name printed under the crest. */
  label: string
}

export type ThemeTextureKind =
  | 'basement-paneling'
  | 'basement-floor'
  | 'basement-ceiling'

/** A change to one existing material. Anything left out keeps the lounge value. */
export interface SurfaceSpec {
  texture?: { kind: ThemeTextureKind; repeat?: readonly [number, number] }
  /** Also drive emissive from the texture (self-lit panels, windows, glowing seams). */
  glowTexture?: boolean
  color?: string
  roughness?: number
  metalness?: number
  envMapIntensity?: number
  emissive?: string
  emissiveIntensity?: number
  /** Drop the lounge's texture map (a plain painted or lacquered finish). */
  plain?: boolean
  /** Drop the lounge's fibre bump (marble, concrete and glass are smooth). */
  flat?: boolean
  clearcoat?: number
  clearcoatRoughness?: number
  /** MeshPhysicalMaterial anisotropy (the brass is brushed, 0.5); 0 = isotropic. */
  anisotropy?: number
}

export interface FeltSpec {
  palette: FeltPalette
  /** Multiplies the printed palette (the stock felt uses a mid grey). */
  tint?: string
  roughness?: number
  envMapIntensity?: number
  bumpScale?: number
}

export interface NeonSpec {
  text: string
  /** Outer glow and tube stroke. */
  glow: string
  /** Tube core (warm or tinted, never pure white, so bloom stays legible). */
  core: string
  intensity: number
}

export type ThemePropsId = 'basement'

export interface ShellSpec {
  floor: SurfaceSpec | null
  backWall: SurfaceSpec | null
  sideWalls: SurfaceSpec | null
  wainscot: SurfaceSpec | null
  sideWainscot: SurfaceSpec | null
  ceiling: SurfaceSpec | null
  chairRail: SurfaceSpec | null
  /** The merged pilaster, beam and moulding mesh (walnut in the lounge). */
  pilasters: SurfaceSpec | null
}

export interface TableThemeDef {
  id: TableThemeId
  label: string
  /** One line describing the room. */
  blurb: string
  background: string
  fog: { color: string; density: number }
  environmentIntensity: number
  lights: {
    key: LightSpec
    rimLeft: LightSpec
    rimRight: LightSpec
    bounce: LightSpec
    front: LightSpec
    fill: FillSpec
  }
  /** Bloom feel: strength multiplier plus the pass's own threshold and radius. */
  bloom: { scale: number; threshold: number; radius: number }
  /** Colour of the light cone over the felt and its dust. */
  cone: { color: string }
  felt: FeltSpec | null
  rail: SurfaceSpec | null
  /** The shared metal on the felt inlay, rail bead and cup holders. */
  brass: SurfaceSpec | null
  apron: SurfaceSpec | null
  shell: ShellSpec
  /** Lounge decor (by object name) this theme hides. */
  hide: readonly string[]
  /** Replaces the lounge's POKER NIGHT sign; null keeps the stock sign. */
  neon: NeonSpec | null
  props: ThemePropsId | null
}

/** Base-room decor the basement drops: it is all warm-teal art deco. */
const LOUNGE_STYLE_DECOR = [
  'framed-poster',
  'gallery-prints',
  'wall-pilasters',
  'lamp-halos-and-washes',
  'carpet-light-pool',
  'pendant-lamp',
  'pendant-haze',
  'neon-sign',
  'emerald-back-bar',
] as const

const BASEMENT: TableThemeDef = {
  id: 'basement',
  label: 'Basement',
  blurb: 'A cozy, dim home game: wood paneling, a bare bulb, a fridge and cold ones.',
  background: '#0b0705',
  // Depth falloff: a warm, smoky veil that thickens toward the walls (about 2% at the
  // table's far rail, 10 to 15% on the back wall), so the room reads as air, not a backdrop.
  fog: { color: '#1a120b', density: 0.031 },
  // Scales the procedural basement probe (sceneLighting BASEMENT_ENV), which
  // is far darker than the generic room the other themes reflect. Kept low
  // enough that the bulb's pool on the felt, not the ambient, lights the room.
  environmentIntensity: 1.1,
  lights: {
    // Tungsten bulb, a little less orange so skin reads as skin, not tan.
    // Hotter, in a narrower cone (sceneLighting KEY_CONE_ANGLE): the felt is the brightest thing in the room.
    key: { color: '#ffc488', intensity: 148 },
    // Faint warm backlight on hair and shoulders only (no stage rim look).
    rimLeft: { color: '#d8ad84', intensity: 16 },
    rimRight: { color: '#e2b68a', intensity: 17 },
    // Felt bounce under chins, desaturated (real bounce off green cloth).
    bounce: { color: '#86ad8e', intensity: 4.5 },
    // Soft fill from the camera side: hands, arms on the rail, near faces.
    front: { color: '#ffd2a4', intensity: 10 },
    // Low sky fill: shadow sides of faces and the room corners stay dark (cinematic key-to-fill).
    fill: { sky: '#b09a80', ground: '#24170c', intensity: 0.28 },
  },
  bloom: { scale: 1, threshold: 0.98, radius: 0.34 },
  cone: { color: '#ffcf8a' },
  felt: {
    palette: {
      // A bright pool under the bare bulb falling off to a dark edge at the rail (an even green read as flat).
      pool: ['#40ad74', '#1d6643', '#06241a'],
      line: '236, 224, 186',
      accent: '236, 224, 186',
      shade: '2, 24, 14',
      highlight: '170, 230, 190',
      label: 'FRIDAY NIGHT GAME',
    },
    tint: '#a8a8a8',
    roughness: 1,
    envMapIntensity: 0.2,
    bumpScale: 0.5,
  },
  // The rail albedo is a neutral hide grain, so `color` IS the leather dye: a deep saddle brown
  // (the earlier cognac tan read as one wide orange band, and the hero's hands lay on it tone on tone).
  // Rail, brass and apron carry roughness maps (means ~0.91, ~0.58, ~0.85): `roughness` multiplies them.
  // The waxed top coat rides the hide's own wear map and grain (tableArt.ts), so its highlight breaks up
  // over the pebbles and polishes along the forearm crest instead of reading as one smooth plastic band.
  rail: { color: '#8a5234', roughness: 0.55, clearcoat: 0.7, clearcoatRoughness: 0.5, envMapIntensity: 0.9 },
  // Old dulled brass, not brushed: with anisotropy the key light smeared along the inlay at
  // the felt's far left/right into a blown white neon-like streak.
  brass: { color: '#9a7850', roughness: 0.95, metalness: 0.8, envMapIntensity: 0.45, anisotropy: 0 },
  // Gloss-varnished oak: the tint is near white so the grain map's own browns show. A full, tight
  // clearcoat over the grain gives the apron a lacquer reflection (at roughness 0.1 the landing's rim spots blew out on it).
  apron: { color: '#ecd8c0', roughness: 0.66, clearcoat: 0.8, clearcoatRoughness: 0.24, envMapIntensity: 0.85 },
  shell: {
    // Basement surfaces carry baked roughness maps, so `roughness` here is a multiplier (1 = as painted).
    // The braided rug is a separate mesh in the prop set; this is the bare sealed slab (8-unit tiles).
    floor: {
      texture: { kind: 'basement-floor', repeat: [5, 5] },
      color: '#ffffff',
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0.35,
      flat: true,
    },
    // Paneling dye slightly darkened and desaturated: at #fff the lit wall was a bright
    // orange cabin that out-shone the faces in front of it.
    backWall: {
      texture: { kind: 'basement-paneling', repeat: [5, 1.4] },
      color: '#d2c3b6',
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0.55,
    },
    sideWalls: {
      texture: { kind: 'basement-paneling', repeat: [4, 1.4] },
      color: '#d2c3b6',
      roughness: 1,
      metalness: 0,
      // Dimmer than the back wall: the side walls are far from the bulb, so the room falls off.
      envMapIntensity: 0.38,
    },
    wainscot: null,
    sideWainscot: null,
    ceiling: null,
    chairRail: null,
    pilasters: null,
  },
  hide: [
    ...LOUNGE_STYLE_DECOR,
    'lounge-decor',
    'art-deco-wall-sconce',
    'coffered-ceiling',
    'side-wainscot',
    'room-wainscot',
    'room-trim-brass',
    'room-chair-rail',
  ],
  neon: { text: 'HOME GAME', glow: '#ff7a2a', core: '#ffb070', intensity: 0.8 },
  props: 'basement',
}

export const TABLE_THEMES: Readonly<Record<TableThemeId, TableThemeDef>> = {
  basement: BASEMENT,
}

export function getTableTheme(id: unknown): TableThemeDef {
  return TABLE_THEMES[normalizeTableTheme(id)]
}

/**
 * Every lounge object name some theme can hide, plus the unnamed shell parts
 * themeApply.ts names. The apply step owns the visibility of exactly these.
 */
export const THEME_MANAGED_NAMES: readonly string[] = Array.from(new Set(
  TABLE_THEME_IDS.flatMap(id => TABLE_THEMES[id].hide)
))
