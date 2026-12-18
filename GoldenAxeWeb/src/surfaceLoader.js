import * as THREE from 'three';

/**
 * The pictures of the ground, walls and rocks in assets/env/tex. The Android build puts a loader of its own in this
 * one's place (android/mobile/surfaceLoader.js), for pictures packed for a phone's graphics chip.
 * @param {string} path without its ending
 * @returns {Promise<THREE.Texture>}
 */
export function loadSurface(path) {
    return new THREE.TextureLoader().loadAsync(`${path}.jpg`);
}
