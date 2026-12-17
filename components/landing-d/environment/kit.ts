/**
 * Merge buckets: every builder pushes coloured parts into these lists, and
 * index.ts turns each list into ONE mesh with one material (one draw call).
 */
import * as THREE from 'three'
import { tint, type Part } from './util'

export interface Kit {
  /** Wall boards and ceiling (plank wood, vertex-tinted, world UVs). */
  shell: Part[]
  /** Floor and riser deck (plank wood, glossier). */
  floor: Part[]
  /** Beams, trim, frames, furniture wood (plank wood, vertex-tinted). */
  wood: Part[]
  /** Couch and stool hides (leather, vertex-tinted). */
  leather: Part[]
  /** Brass, chrome and iron (vertex-tinted metal). */
  metal: Part[]
  /** Self-lit shades, bulbs and LED strips (unlit, values above 1 bloom). */
  emissive: Part[]
  /** Additive soft-glow cards (light pools, halos, bar backlight). */
  glow: Part[]
  /** Posters, photos and pennants (art atlas UVs). */
  art: Part[]
  /** Picture glazing: reflection-only layer over the art. */
  pictureGlass: Part[]
  /** Bottles and glassware shells (transparent glass). */
  glass: Part[]
  /** Liquid and labels inside the bottles (opaque, backlit glow from vertex colour). */
  liquid: Part[]
  /** Smoked bar mirror. */
  mirror: Part[]
  /** Static haze cards. */
  haze: Part[]
}

export function createKit(): Kit {
  return {
    shell: [], floor: [], wood: [], leather: [], metal: [], emissive: [], glow: [],
    art: [], pictureGlass: [], glass: [], liquid: [], mirror: [], haze: [],
  }
}

export type Face = '+z' | '-z' | '+x' | '-x' | 'up' | 'down'

/** A flat w x h quad centred at (x, y, z) facing `face`, UV 0..1. */
export function quad(w: number, h: number, x: number, y: number, z: number, face: Face, segX = 1, segY = 1) {
  const geometry = new THREE.PlaneGeometry(w, h, segX, segY)
  if (face === '-z') geometry.rotateY(Math.PI)
  else if (face === '+x') geometry.rotateY(Math.PI / 2)
  else if (face === '-x') geometry.rotateY(-Math.PI / 2)
  else if (face === 'up') geometry.rotateX(-Math.PI / 2)
  else if (face === 'down') geometry.rotateX(Math.PI / 2)
  return geometry.translate(x, y, z)
}

/** Additive glow card: colour times gain is what it adds at its centre. */
export function glowCard(kit: Kit, w: number, h: number, x: number, y: number, z: number, face: Face, color: THREE.ColorRepresentation, gain: number) {
  kit.glow.push(tint(quad(w, h, x, y, z, face), color, gain))
}

/** Offsets a point off a wall by `d` toward the room. */
export function offWall(wall: 'back' | 'right' | 'left', d: number) {
  return wall === 'back' ? new THREE.Vector3(0, 0, d) : wall === 'right' ? new THREE.Vector3(-d, 0, 0) : new THREE.Vector3(d, 0, 0)
}

export function wallFace(wall: 'back' | 'right' | 'left'): Face {
  return wall === 'back' ? '+z' : wall === 'right' ? '-x' : '+x'
}

/** Rotation (about y) that turns a +z-facing part to face out of `wall`. */
export function wallYaw(wall: 'back' | 'right' | 'left') {
  return wall === 'back' ? 0 : wall === 'right' ? -Math.PI / 2 : Math.PI / 2
}
