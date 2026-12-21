import * as THREE from 'three'

/**
 * The room's per-frame matrix work, cut to what is drawn.
 *
 * three walks every object there is on every render: of the ~3,300 in a full
 * room some 2,400 are hidden (stand-in bodies, spare chips, props waiting to
 * be used). And Skeleton.update writes each bone twice over (a product, then a
 * copy), for a thousand bones a frame.
 */

const nativeWalk = THREE.Object3D.prototype.updateMatrixWorld

/**
 * Object3D.updateMatrixWorld that does not go below a hidden object. The
 * hidden object's own matrices stay current; what is under it is brought up to
 * date on the first walk after it is shown. (Code that needs a hidden part's
 * place asks with getWorldPosition / updateWorldMatrix, as it always had to.)
 */
export function updateVisibleMatrixWorld(object: THREE.Object3D, force = false) {
  if (object.matrixAutoUpdate) object.updateMatrix()
  let below = force
  if (object.matrixWorldNeedsUpdate || force) {
    if (object.matrixWorldAutoUpdate) {
      if (object.parent === null) object.matrixWorld.copy(object.matrix)
      else object.matrixWorld.multiplyMatrices(object.parent.matrixWorld, object.matrix)
    }
    object.matrixWorldNeedsUpdate = false
    below = true
  }
  if (!object.visible) {
    // Whatever changed here still has to reach the children once it is shown.
    if (below) object.matrixWorldNeedsUpdate = true
    return
  }
  const { children } = object
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]!
    // Cameras, skinned meshes and anything with a walk of its own keep it.
    if (child.updateMatrixWorld === nativeWalk) updateVisibleMatrixWorld(child, below)
    else child.updateMatrixWorld(below)
  }
}

const IDENTITY = new THREE.Matrix4()

/** Skeleton.update, writing each bone's matrix straight into the texture's array (the last row is always 0 0 0 1). */
export function updateSkeleton(this: THREE.Skeleton) {
  const { bones, boneInverses, boneTexture } = this
  const out = this.boneMatrices as Float32Array
  for (let index = 0, at = 0; index < bones.length; index += 1, at += 16) {
    const a = (bones[index] ? bones[index]!.matrixWorld : IDENTITY).elements
    const b = boneInverses[index]!.elements
    const a0 = a[0]!, a1 = a[1]!, a2 = a[2]!, a4 = a[4]!, a5 = a[5]!, a6 = a[6]!, a8 = a[8]!, a9 = a[9]!, a10 = a[10]!
    for (let column = 0; column < 16; column += 4) {
      const x = b[column]!, y = b[column + 1]!, z = b[column + 2]!
      out[at + column] = a0 * x + a4 * y + a8 * z
      out[at + column + 1] = a1 * x + a5 * y + a9 * z
      out[at + column + 2] = a2 * x + a6 * y + a10 * z
      out[at + column + 3] = 0
    }
    out[at + 12]! += a[12]!
    out[at + 13]! += a[13]!
    out[at + 14]! += a[14]!
    out[at + 15] = 1
  }
  if (boneTexture !== null && boneTexture !== undefined) boneTexture.needsUpdate = true
}

/** Makes `scene` walk only what is shown, and every skeleton use the direct update. */
export function installMatrixWalk(scene: THREE.Scene) {
  scene.updateMatrixWorld = force => updateVisibleMatrixWorld(scene, force)
  THREE.Skeleton.prototype.update = updateSkeleton
}
