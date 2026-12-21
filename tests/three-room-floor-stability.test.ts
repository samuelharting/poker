import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const sceneSource = readFileSync(join(process.cwd(), 'components', 'three', 'DesktopPokerRoom3D.tsx'), 'utf8')
const roomArtSource = readFileSync(join(process.cwd(), 'components', 'three', 'roomArt.ts'), 'utf8')

describe('desktop room rendering stability', () => {
  it('uses a bounded native WebGL renderer and disposes its resources', () => {
    expect(sceneSource).toContain('new THREE.WebGLRenderer')
    // Capped (and NaN-safe) through cameraSafety.getSafePixelRatio, covered in three-black-screen-guards.
    expect(sceneSource).toContain('renderer.setPixelRatio(getSafePixelRatio(')
    expect(sceneSource).toContain("canvas.addEventListener('webglcontextlost'")
    expect(sceneSource).toContain("canvas.addEventListener('webglcontextrestored'")
    expect(sceneSource).toContain("document.addEventListener('visibilitychange'")
    expect(sceneSource).toContain('resizeObserver.disconnect()')
    expect(sceneSource).toContain('disposeObject(scene)')
    expect(sceneSource).toContain('renderer.dispose()')
    expect(sceneSource).not.toContain('renderer.forceContextLoss()')
    expect(sceneSource).not.toContain('@react-three/fiber')
    expect(sceneSource).not.toContain('ContactShadows')
    expect(sceneSource).not.toContain('useGLTF')
  })

  it('uses cached local rigged avatars while retaining an immediate procedural fallback', () => {
    expect(sceneSource).toContain('new THREE.SphereGeometry')
    expect(sceneSource).toContain('new THREE.CylinderGeometry')
    expect(sceneSource).toContain('new THREE.TorusGeometry')
    expect(sceneSource).toContain('createAvatarAssetInstance')
    expect(sceneSource).toContain('disposeAvatarAssetInstance')
    expect(sceneSource).toContain('fallbackAvatar.visible')
    expect(sceneSource).toContain('avatarGeneration')
    expect(sceneSource).toContain("avatarLoadStatus: 'idle' | 'loading' | 'loaded' | 'failed'")
    expect(sceneSource).toContain("seat.avatarLoadStatus = 'failed'")
    expect(sceneSource).toContain('performance.now() + getAvatarRetryDelayMs(seat.avatarFailureCount)')
    expect(sceneSource).toContain('seat.fallbackAvatar.visible = seat.avatar === null')
    expect(sceneSource).toContain('host.dataset.avatarRenderer')
  })

  it('honors reduced motion and restores material render modes after folds', () => {
    expect(sceneSource).toContain("window.matchMedia('(prefers-reduced-motion: reduce)')")
    expect(sceneSource).toContain("motionPreference.addEventListener('change'")
    expect(sceneSource).toContain('animateWagers(runtime, time, reducedMotion)')
    expect(sceneSource).toContain('const smoothing = reducedMotion ? 1')
    expect(sceneSource).toContain("const FOLD_MATERIAL_BASELINE = 'pokerFoldMaterialBaseline'")
    // Folded players stay opaque (no sorting glitches) and dim instead.
    expect(sceneSource).toContain('function applyFoldTint(material: THREE.Material, folded: boolean)')
    expect(sceneSource).toContain('tinted.color.copy(baseline.color)')
    expect(sceneSource).toContain('if (folded) tinted.color.multiplyScalar(0.5)')
    expect(sceneSource).toContain('seat.foldMaterials.forEach')
    expect(sceneSource).toContain('restoreAvatarBoneOffsets(seat)')
    expect(sceneSource).toContain('returnAvatarToIdle(seat)')
  })

  it('adds deterministic table detail, staggered props, and a readable winner celebration', () => {
    expect(sceneSource).toContain('createStylizedTable()')
    expect(sceneSource).toContain('createCarpetTexture()')
    expect(roomArtSource).toContain('seededRandom(0x3344524f)')
    expect(sceneSource).toContain('seat.cardMeshes.forEach')
    expect(sceneSource).toContain('wager.chipMeshes.forEach')
    expect(sceneSource).toContain('animatePot(runtime, time, reducedMotion, host)')
    // (Owner: no gold halo or sparkles round the winner.)
    expect(sceneSource).not.toContain('winnerHalo')
    expect(sceneSource).not.toContain('winnerSparkles')
    // One always-on accent light follows the winner; toggling per-seat lights
    // changed the light count and recompiled every shader at showdown.
    expect(sceneSource).not.toContain('winnerLight')
    expect(sceneSource).toContain('const accentGoal = winnerSeat ?')
    expect(sceneSource).toContain('function applySeatFoldVisualState(seat: SeatRuntime)')
    expect(sceneSource.match(/applySeatFoldVisualState\(seat\)/g)).toHaveLength(2)
    expect(sceneSource).toContain('seat.avatar.modelKey === profile.modelKey')
    expect(sceneSource).toContain('data-winner-count')
  })
})
