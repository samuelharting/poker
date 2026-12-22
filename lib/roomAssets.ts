import { preload } from 'react-dom'
import { versionedAssetUrl } from './assetVersion'

/**
 * The files the 3D table's first frame cannot draw without (the table model
 * and its baked shadow maps; see TABLE_MODEL_URL and friends in
 * components/three/tableStructure.ts, which this mirrors so the landing page
 * does not pull three.js in just for three URLs). Preloading them lets the
 * browser fetch them while the 3D chunk is still downloading, instead of after.
 * The modes match what three's loaders send, and the URLs carry the same
 * ?v=<hash> (versionedAssetUrl), so the preloaded copy is reused.
 */
const FIRST_FRAME_ASSETS: ReadonlyArray<{ href: string; as: 'fetch' | 'image' }> = [
  { href: '/models/room/poker-table.glb', as: 'fetch' },
  { href: '/models/room/poker-table-ao.webp', as: 'image' },
  { href: '/models/room/poker-table-floor.webp', as: 'image' },
]

/** Asks the browser to fetch the table's first-frame files now (a <link rel=preload> each; harmless to repeat). */
export function preloadRoomFirstFrameAssets() {
  for (const { href, as } of FIRST_FRAME_ASSETS) {
    try {
      preload(versionedAssetUrl(href), { as, crossOrigin: 'anonymous' })
    } catch {
      // Only a hint: the loaders fetch them anyway.
    }
  }
}

interface NetworkInformationLike {
  saveData?: boolean
  effectiveType?: string
}

/**
 * True on a data saver, a slow link (3G or worse) or a phone with 2 GB of
 * memory or less: optional downloads (Lady Luck's body before she is ever
 * summoned) wait until they are really needed there.
 */
export function isConstrainedDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  const nav = navigator as Navigator & { connection?: NetworkInformationLike; deviceMemory?: number }
  const connection = nav.connection
  if (connection?.saveData === true) return true
  if (connection?.effectiveType && /(^|-)2g$|^3g$/.test(connection.effectiveType)) return true
  return typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 2
}
