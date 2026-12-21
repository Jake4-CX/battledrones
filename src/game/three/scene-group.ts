import * as THREE from "three";

/**
 * A group that doesn't work out again, every frame, where things are that
 * aren't drawn or don't move (DRAWING.md). three.js does so for the whole
 * scene, hidden or not: late in a big battle that is thousands of parts.
 *
 * A hidden child is left alone and brought up to date the frame it shows. One
 * whose owner says it stands `still` is worked out once more, then left alone
 * until the owner says otherwise. (Anything that asks an object for a world
 * position gets it fresh all the same: localToWorld and the like work it out.)
 */
export class SceneGroup extends THREE.Group {
  override updateMatrixWorld(force?: boolean): void {
    if (this.matrixAutoUpdate) this.updateMatrix();
    if (this.matrixWorldNeedsUpdate || force) {
      if (this.parent) this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix);
      else this.matrixWorld.copy(this.matrix);
      this.matrixWorldNeedsUpdate = false;
    }
    for (const c of this.children) {
      if (!c.visible) continue;
      const d = c.userData as { still?: boolean; settled?: boolean };
      if (d.still && d.settled) continue;
      c.updateMatrixWorld(true);
      d.settled = d.still === true;
    }
  }
}

/** Say whether a child of a SceneGroup stands still, every part of it. */
export function setStill(o: THREE.Object3D, still: boolean): void {
  o.userData.still = still;
  if (!still) o.userData.settled = false;
}
