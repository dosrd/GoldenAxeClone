import * as THREE from 'three';

/**
 * A phone has little graphics memory, and Android closes the app that takes too much of it. The game keeps the men and
 * the scenery of earlier chapters, so that they need not be read again; on a computer their pictures and shapes may as
 * well stay on the graphics card. On a phone they are taken off it between two chapters. Nothing is lost by that:
 * three.js sends whatever is drawn again back to it by itself.
 *
 * Three.js keeps no list of what it has sent, but it listens to each of them for its end, and so it can be told.
 */
const sent = new Set();               // weak references: what nobody else holds on to any more is not to be kept by this

export function watchMemory() {
    const { addEventListener } = THREE.EventDispatcher.prototype;
    for (const { prototype } of [THREE.Texture, THREE.BufferGeometry]) {
        prototype.addEventListener = function listen(type, heard) {
            addEventListener.call(this, type, heard);
            if (type === 'dispose') sent.add(this.sentRef ??= new WeakRef(this));
        };
    }
}

/** Take everything off the graphics card, apart from what was drawn there and exists nowhere else. */
export function freeMemory() {
    const all = [...sent];
    sent.clear();
    for (const ref of all) {
        const it = ref.deref();
        if (!it) continue;
        if (it.isRenderTargetTexture || it.isDepthTexture) sent.add(ref);
        else it.dispose();
    }
}
