import { preload } from 'react-dom'

/**
 * The files the 3D table's first frame cannot draw without (the table model
 * and its baked shadow maps; see TABLE_MODEL_URL and friends in
 * components/three/tableStructure.ts, which this mirrors so the landing page
 * does not pull three.js in just for three URLs). Preloading them lets the
 * browser fetch them while the 3D chunk is still downloading, instead of after.
 * The modes match what three's loaders send, so the preloaded copy is reused.
 */
const FIRST_FRAME_ASSETS: ReadonlyArray<{ href: string; as: 'fetch' | 'image' }> = [
  { href: '/models/room/poker-table.glb', as: 'fetch' },
  { href: '/models/room/poker-table-ao.jpg', as: 'image' },
  { href: '/models/room/poker-table-floor.jpg', as: 'image' },
]

/** Asks the browser to fetch the table's first-frame files now (a <link rel=preload> each; harmless to repeat). */
export function preloadRoomFirstFrameAssets() {
  for (const { href, as } of FIRST_FRAME_ASSETS) {
    try {
      preload(href, { as, crossOrigin: 'anonymous' })
    } catch {
      // Only a hint: the loaders fetch them anyway.
    }
  }
}
