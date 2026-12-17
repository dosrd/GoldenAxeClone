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

// A bare bulb hung low over the road burns a white patch into it, and whoever walks under it goes white at the head
// and dark below. A soft lamp is wide and hangs mostly towards the eye: whatever is nearer to it than this many metres
// is lit from in front, about as strongly as the hero it was hung for. Further off it is like any other light.
const SOFT_REACH = 5.8;
const TO_LAMP = 'vec3 lVector = pointLight.position - geometryPosition;';
const FALLOFF = 'getDistanceAttenuation( lightDistance, pointLight.distance, pointLight.decay )';
const lit = THREE.ShaderChunk.lights_pars_begin;
const canBeSoft = lit.includes(TO_LAMP) && lit.includes(FALLOFF);
if (canBeSoft) {
    // Every lit material shares this piece of shader. A negative decay is how a light says in it that it is soft.
    THREE.ShaderChunk.lights_pars_begin = lit.replace(TO_LAMP, /* glsl */ `${TO_LAMP}
		float trueDistance = length( lVector );
		float within = pointLight.decay < 0.0 ? max( ${SOFT_REACH.toFixed(1)} - trueDistance, 0.0 ) : 0.0;
		float shift = within * within / ( within + 1.0 );
		lVector.z += shift;   // in view space this is towards the eye`)
        .replace(FALLOFF, 'getDistanceAttenuation( trueDistance + 1.25 * shift, pointLight.distance, abs( pointLight.decay ) )');
}

// Most fires and lamps reach only a small part of the picture, and nothing comes from the sun where something stands in
// front of it. three.js works out how every light plays on the surface all the same, to add nothing in the end. Passing
// over the dark ones leaves the picture exactly as it was and takes a good share off the cost of a lit pixel.
const PLAY = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin
    .replaceAll(PLAY, `if ( directLight.color.r + directLight.color.g + directLight.color.b > 0.0 ) ${PLAY}`);

// A film lights its actors better than the set they stand in, and this does the same: whatever lightAsFighter() has marked
// takes more of the light that falls on it, so the fighters stand out from a dark place and the place stays as dark as it
// is meant to be. It goes into the shade, as a fill light does. Where somebody is brightly lit already he gets next to
// none, or pale skin beside a fire would burn out. 0 is none; each chapter sets its own (`fighterLight` in world.js).
export const FIGHTER_LIGHT = { value: 0 };
THREE.ShaderChunk.lights_pars_begin = /* glsl */ `
#ifdef ON_A_FIGHTER
	uniform float uFighterLight;
#endif
${THREE.ShaderChunk.lights_pars_begin}`;
THREE.ShaderChunk.lights_fragment_end += /* glsl */ `
#ifdef ON_A_FIGHTER
	vec3 onHim = reflectedLight.directDiffuse + reflectedLight.directSpecular + reflectedLight.indirectDiffuse + reflectedLight.indirectSpecular;
	float brought = 1.0 + uFighterLight / ( 1.0 + 4.0 * dot( onHim, vec3( 0.2126, 0.7152, 0.0722 ) ) );
	reflectedLight.directDiffuse *= brought;
	reflectedLight.directSpecular *= brought;
	reflectedLight.indirectDiffuse *= brought;
	reflectedLight.indirectSpecular *= brought;
#endif`;

/** Everything under `root` belongs to a fighter: see FIGHTER_LIGHT. To be called before it is first drawn. */
export function lightAsFighter(root) {
    root.traverse((o) => {
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
            if (m && m.isMeshStandardMaterial) m.defines.ON_A_FIGHTER = '';
        }
    });
}

export class VirtualLight extends THREE.Object3D {
    constructor(color = 0xffffff, intensity = 1, distance = 0, decay = 2) {
        super();
        this.isVirtualLight = true;
        this.color = new THREE.Color(color);
        this.intensity = intensity;
        this.distance = distance;
        this.decay = decay;
        this.priority = 1;
        this.soft = false;        // a wide soft lamp, not a bulb or a flame: see SOFT_REACH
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
            real.decay = v.soft && canBeSoft ? -v.decay : v.decay;
        }
    }
}
