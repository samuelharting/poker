import { TWO_D_LAYOUT_QUERY } from '@/lib/layoutMode'
import { loadDesktopRoomView } from '@/lib/desktopRoomView'
import { versionedAssetUrl } from '@/lib/assetVersion'
import { preloadRoomFirstFrameAssets } from '@/lib/roomAssets'

/** Mirrors DOG_MODEL_URL (components/three/roomDogModel.ts), without pulling three.js in. */
const ROOM_DOG_MODEL = '/models/dog/dog.glb'

/**
 * The desktop 3D room (three.js plus the room code) is by far the biggest
 * download of the app, so it is a lazy chunk. This file holds the ONE import()
 * of it: PokerTable renders it through next/dynamic with `loadDesktopRoom3D`,
 * and the room page calls `preloadDesktopRoom3D` to start the download early
 * (while the name gate is up, or while the socket is still connecting) instead
 * of after the first table snapshot. Keep it to this single import() site: a
 * second one elsewhere can make the bundler emit, and the browser fetch, the
 * same megabyte twice.
 *
 * Phones, tablets, narrow windows, the 2D ("Chill") table and a tab that fell
 * back from 3D never use the chunk, so the preload does nothing there: they
 * must never download it. Same rule as PokerTable's own choice of table.
 */

type Room3DModule = typeof import('@/components/three/DesktopPokerRoom3D')

let pending: Promise<Room3DModule> | null = null

export function loadDesktopRoom3D(): Promise<Room3DModule> {
  pending ??= import('@/components/three/DesktopPokerRoom3D').catch(error => {
    // Offline or a failed chunk: forget it, so the next ask tries again.
    pending = null
    throw error
  })
  return pending
}

/**
 * What PokerTable hands to next/dynamic. When the chunk is already here (the
 * preload won), the room would otherwise mount in the same commit as the table
 * and its scene build (a second or two of main thread) would hold back the
 * table's first paint. Waiting one painted frame puts the seats, cards and
 * buttons on screen first; the room follows right after.
 */
export function loadDesktopRoom3DAfterPaint(): Promise<Room3DModule> {
  return loadDesktopRoom3D().then(module => new Promise<Room3DModule>(resolve => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      resolve(module)
    }
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      finish()
      return
    }
    // After the frame that paints the table. The timer covers a hidden tab, where no frame comes.
    window.requestAnimationFrame(() => window.setTimeout(finish, 0))
    window.setTimeout(finish, 250)
  }))
}

/** True when this tab will show the 3D room rather than the flat table. */
export function wantsDesktopRoom3D(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  if (window.matchMedia(TWO_D_LAYOUT_QUERY).matches) return false
  if (!window.matchMedia('(min-width: 1024px)').matches) return false
  try {
    if (window.sessionStorage.getItem('poker_scene_mode') === 'chill') return false
    if (window.sessionStorage.getItem('poker-night:3d-fallback')) return false
  } catch {
    // Blocked storage: no saved choice to read, so the default (3D) stands.
  }
  return true
}

/**
 * Start downloading the 3D room now if this tab is going to show it, and
 * start the basement's texture bakes (workers, or last visit's cached pixels)
 * so they are done by the time the room builds instead of holding its first
 * frame.
 */
export function preloadDesktopRoom3D(): void {
  if (!wantsDesktopRoom3D()) return
  // The small one first: the table waits for it.
  const view = loadDesktopRoomView()
  void loadDesktopRoom3D().catch(() => {})
  preloadRoomFirstFrameAssets()
  void view.then(({ prebakeScenePixels, prebakeBasementPbr }) => {
    // Table maps first (short), so a one-worker pool does not queue them behind the basement.
    prebakeScenePixels()
    prebakeBasementPbr()
  }).catch(() => {
    // The room starts them itself.
  })
}

/** Puts a file in the browser's cache, behind anything the page itself wants. */
async function cacheQuietly(url: string, signal: AbortSignal): Promise<void> {
  const response = await fetch(url, { priority: 'low', signal } as RequestInit)
  await response.arrayBuffer()
}

/**
 * The landing page's warm-up for the next click, once that page is quiet: the
 * table's stylesheets (Next only prefetches its code), and on a
 * computer the 3D room's code and the models its first moments always need.
 * One small file after another, so it never crowds the line. Every one of them
 * is an immutable URL, so the room takes it from the cache. The texture bakes
 * are left to the room (their pixels are kept from the landing's own 3D).
 */
export async function warmRoom(path: string, { tableLoaded, signal }: { tableLoaded: boolean; signal: AbortSignal }): Promise<void> {
  const page = await (await fetch(path, { priority: 'low', signal } as RequestInit)).text()
  const files = new Set(page.match(/\/_next\/static\/css\/[\w-]+\.css/g) ?? [])
  const desktop = wantsDesktopRoom3D()
  if (desktop) {
    void loadDesktopRoomView().catch(() => {})
    void loadDesktopRoom3D().catch(() => {})
    // The landing's own 3D room already fetched these.
    if (!tableLoaded) preloadRoomFirstFrameAssets()
  }
  const here = new Set([...document.styleSheets].map(sheet => sheet.href?.replace(window.location.origin, '')))
  for (const file of files) if (!here.has(file)) await cacheQuietly(file, signal)
  if (desktop) await cacheQuietly(versionedAssetUrl(ROOM_DOG_MODEL), signal)
}
