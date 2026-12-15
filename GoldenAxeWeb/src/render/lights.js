import * as THREE from 'three';

/**
 * Pooled point lights.
 *
 * Adding or removing a real light changes the light count, which makes three.js
 * build new shader programs for every lit material: a visible hitch the first
 * time each count is seen, and a per-pixel cost for every extra light after.
 *
 * Effects, fires, projectiles and creatures therefore create VirtualLights:
 * plain scene nodes that only describe a light. Each frame the pool gives the
 * few that matter most on screen to a fixed set of real point lights.
 */

const registry = new Set();
const tmpPos = new THREE.Vector3();

export class VirtualLight extends THREE.Object3D {
    constructor(color = 0xffffff, intensity = 1, distance = 0, decay = 2) {
        super();
        this.isVirtualLight = true;
        this.color = new THREE.Color(color);
        this.intensity = intensity;
        this.distance = distance;
        this.decay = decay;
        this.priority = 1;
        this.addEventListener('added', () => registry.add(this));
        this.addEventListener('removed', () => registry.delete(this));
    }
}

export class LightPool {
    constructor(scene, count = 4) {
        this.scene = scene;
        this.lights = [];
        this.assigned = [];
        this.candidates = [];
        this.setCount(count);
    }

    /** Changing the count recompiles lit shaders once; only do it on a quality change. */
    setCount(count) {
        while (this.lights.length > count) {
            const l = this.lights.pop();
            this.scene.remove(l);
            l.dispose();
        }
        while (this.lights.length < count) {
            const l = new THREE.PointLight(0xffffff, 0, 10, 2);
            l.castShadow = false;
            this.scene.add(l);
            this.lights.push(l);
        }
        this.assigned.length = count;
    }

    /** Forget lights that are no longer part of the scene (call when a stage is torn down). */
    prune() {
        for (const v of registry) {
            if (!this.isLive(v)) registry.delete(v);
        }
    }

    isLive(v) {
        let o = v;
        while (o) {
            if (!o.visible) return false;
            if (o === this.scene) return true;
            o = o.parent;
        }
        return false;
    }

    /**
     * @param {THREE.Vector3} focus point the camera is looking at; lights near it win
     */
    update(focus) {
        const cand = this.candidates;
        cand.length = 0;
        for (const v of registry) {
            if (v.intensity <= 0.01 || !this.isLive(v)) continue;
            v.updateWorldMatrix(true, false);
            tmpPos.setFromMatrixPosition(v.matrixWorld);
            const d2 = tmpPos.distanceToSquared(focus);
            let score = (v.intensity * v.priority) / (1 + d2 / 120);
            if (this.assigned.includes(v)) score *= 1.25; // hysteresis: avoid flicker between near-equal lights
            v._score = score;
            cand.push(v);
        }
        cand.sort((a, b) => b._score - a._score);

        for (let i = 0; i < this.lights.length; i++) {
            const real = this.lights[i];
            const v = cand[i];
            this.assigned[i] = v || null;
            if (!v) {
                real.intensity = 0;
                continue;
            }
            real.position.setFromMatrixPosition(v.matrixWorld);
            real.color.copy(v.color);
            real.intensity = v.intensity;
            real.distance = v.distance;
            real.decay = v.decay;
        }
    }
}
