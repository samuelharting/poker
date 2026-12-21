import { TWO_D_LAYOUT_QUERY } from '@/lib/layoutMode'
import { readStoredTableTheme } from '@/components/three/tableThemes'
import { prebakeBasementPbr, prebakeScenePixels } from '@/components/three/themeTextureWorkerClient'
import { preloadRoomFirstFrameAssets } from '@/lib/roomAssets'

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
  void loadDesktopRoom3D().catch(() => {})
  preloadRoomFirstFrameAssets()
  try {
    // Table maps first (short), so a one-worker pool does not queue them behind the basement.
    prebakeScenePixels()
    if (readStoredTableTheme() === 'basement') prebakeBasementPbr()
  } catch {
    // The room starts them itself.
  }
}

/**
 * The landing page's quiet warm-up for the next click: only the room's code and
 * the table's first-frame files. The texture bakes are left to the room page
 * (they are kept from the landing's own room, or from the last visit).
 */
export function warmDesktopRoom3D(): void {
  if (!wantsDesktopRoom3D()) return
  void loadDesktopRoom3D().catch(() => {})
  preloadRoomFirstFrameAssets()
}
