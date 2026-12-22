import type * as THREE from 'three'

/**
 * Near things first. three draws solid things in the order their materials were made, so the walls,
 * the floor and the rug were lit in full (seven lights, four samples a pixel) and then painted over
 * by the table, the players and the hero's hands. Drawn last, those pixels are already taken and
 * cost nothing. What ends up on screen is the same: every solid thing writes and tests depth.
 *
 * Three bands: the hero's hands and what is in them, the table and the people, the room behind.
 * Inside a band three's own order stays (it keeps draws of one material together).
 */
interface DrawItem {
  id: number
  object: THREE.Object3D
  material: THREE.Material & { id: number }
  materialVariant?: number
  groupOrder: number
  renderOrder: number
  z: number
}

/** First-person things draw at this render order and up (firstPersonHands.ts). */
const FIRST_PERSON_ORDER = 8

/** The room's shell and its decor: drawn after everything else that is solid. */
export function markBackdrop(root: THREE.Object3D) {
  root.traverse(object => { object.userData.drawLast = true })
}

function band(item: DrawItem) {
  if (item.renderOrder >= FIRST_PERSON_ORDER) return 0
  return item.object.userData.drawLast === true ? 2 : 1
}

export function nearFirst(a: DrawItem, b: DrawItem): number {
  // (Far below everything: a full-screen quad that has to go first.)
  if (a.renderOrder < 0 || b.renderOrder < 0) return a.renderOrder - b.renderOrder || a.id - b.id
  const bands = band(a) - band(b)
  if (bands !== 0) return bands
  if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder
  if (a.material.id !== b.material.id) return a.material.id - b.material.id
  if (a.materialVariant !== b.materialVariant) return (a.materialVariant ?? 0) - (b.materialVariant ?? 0)
  return a.z - b.z || a.id - b.id
}
