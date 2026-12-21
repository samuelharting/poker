'use client'

import { clearFlatTableOffer, useFlatTableOffer } from '@/components/three/threeFallback'

/**
 * Shown over the 3D room when this computer cannot run it well (under about 15
 * fps with every setting at its lowest, or still loading after a long wait):
 * one button to the 2D table, one to stay. Never switches by itself.
 */
export function SlowThreeOffer({ onSwitch }: { onSwitch: () => void }) {
  const offer = useFlatTableOffer()
  if (!offer) return null
  return (
    <div className="three-fallback-notice" role="alertdialog" aria-label="3D table is slow">
      <span>{offer === 'slow' ? '3D is slow on this computer.' : '3D is taking a while to load.'}</span>
      <button
        type="button"
        className="three-fallback-retry"
        onClick={() => {
          clearFlatTableOffer()
          onSwitch()
        }}
      >
        Switch to 2D
      </button>
      <button type="button" className="three-fallback-keep" onClick={() => clearFlatTableOffer(true)}>
        Keep 3D
      </button>
    </div>
  )
}
