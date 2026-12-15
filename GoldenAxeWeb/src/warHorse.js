import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { withRetry } from './loadRetry.js';

/**
 * The Horde's draught horse.
 *
 * The sculpt comes from the 3D generator, rigged but with no moves that suit it, so it is moved
 * from here. Its legs are driven by the ground it has covered, not by a clock: however slowly the
 * wagon drags, the hooves do not slide. Nose to +Z, hooves on y = 0.
 */
const MODEL = 'assets/models/WarHorse_Meshy.glb';
const HEIGHT = 2.42;          // to the ear tips
const loader = new GLTFLoader();
let loading = null;

export function preloadWarHorse() {
    if (!loading) {
        const pending = withRetry(() => loader.loadAsync(MODEL)).then((gltf) => gltf.scene);
        loading = pending;
        // A load that failed for good must not be remembered, or the chapter could never be retried.
        pending.catch(() => { if (loading === pending) loading = null; });
    }
    return loading;
}

const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const PI2 = Math.PI * 2;
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();

// The bones that bend, from the socket down, and where in the stride each leg comes: at a walk the
// four hooves land one after another, at a canter the hind pair drives and the fore pair reaches.
const LEGS = [
    { side: 'L', fore: true, upper: 'frontUprL', knee: 'frontToeL', walk: 0.25, canter: 0.42 },
    { side: 'R', fore: true, upper: 'frontLwrR', knee: 'frontToeR', walk: 0.75, canter: 0.58 },
    { side: 'L', fore: false, upper: 'rearLegL_01', knee: 'rearLwrL', hock: 'rearHorselinkL', foot: 'rearFootL', walk: 0.0, canter: 0.0 },
    { side: 'R', fore: false, upper: 'rearLegR_01', knee: 'rearLwrR', hock: 'rearHorselinkR', foot: 'rearFootR', walk: 0.5, canter: 0.12 },
];
const WALK_STRIDE = 1.75;     // metres covered by one full cycle of the legs
const CANTER_STRIDE = 4.6;
const HIND_Z = -0.95;         // where the hind hooves stand

export class WarHorse {
    /** @param {THREE.Group} scene the loaded model, as `preloadWarHorse` gives it */
    constructor(scene) {
        this.root = new THREE.Group();
        this.body = new THREE.Group();         // pitches and bobs over the legs
        this.root.add(this.body);
        const model = SkeletonUtils.clone(scene);
        model.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model);
        const s = HEIGHT / (box.max.y - box.min.y);
        model.scale.setScalar(s);
        model.position.y = -box.min.y * s;
        this.body.add(model);

        this.bones = new Map();
        model.traverse((o) => {
            if (o.isBone) this.bones.set(o.name, o);
            if (!o.isMesh) return;
            o.castShadow = true;
            o.receiveShadow = true;
            o.frustumCulled = false;
            o.material = o.material.clone();
            o.material.roughness = 0.78;
            o.material.envMapIntensity = 1.0;
            if (o.material.map) o.material.map.anisotropy = 4;
        });
        // How each bone stands at rest, and how its parent does: a turn asked for in the horse's own
        // axes is carried through these, whatever way the bone's axes happen to point.
        this.root.updateMatrixWorld(true);
        this.rest = new Map();
        for (const [name, b] of this.bones) {
            this.rest.set(name, { q: b.quaternion.clone(), parent: b.parent.getWorldQuaternion(new THREE.Quaternion()) });
        }

        this.phase = Math.random();
        this.time = Math.random() * 20;
        this.pace = 0;       // 0 standing, 1 walking
        this.gallop = 0;     // 0 walking, 1 cantering
        this.rear = 0;       // 0 on all fours, 1 up on the hind legs
        this.rearTimer = 0;
    }

    /** Up on the hind legs, then down again. */
    rearUp(dur = 1.5) {
        this.rearTimer = dur;
        this.rearDur = dur;
    }

    /** Turn a bone by `pitch` (positive: what hangs from it swings back) and `roll`, from its rest pose. */
    turn(name, pitch, roll = 0) {
        const b = this.bones.get(name);
        if (!b) return;
        const r = this.rest.get(name);
        _q.setFromAxisAngle(AXIS_X, pitch);
        if (roll) _q.multiply(_q2.setFromAxisAngle(AXIS_Z, roll));
        _q3.copy(r.parent).invert().multiply(_q).multiply(r.parent);
        b.quaternion.copy(_q3).multiply(r.q);
    }

    /**
     * @param {number} dt
     * @param {number} dist metres moved forward this frame
     */
    update(dt, dist) {
        this.time += dt;
        const t = this.time;
        const speed = dt > 0 ? dist / dt : 0;
        const k = Math.min(1, dt * 7);
        this.pace += (clamp(speed / 0.5, 0, 1) - this.pace) * k;
        this.gallop += (clamp((speed - 3.2) / 2.2, 0, 1) - this.gallop) * Math.min(1, dt * 4);
        this.phase = (this.phase + dist / lerp(WALK_STRIDE, CANTER_STRIDE, this.gallop)) % 1;

        if (this.rearTimer > 0) this.rearTimer -= dt;
        const up = this.rearTimer > 0 ? Math.sin(Math.PI * clamp(1 - this.rearTimer / this.rearDur, 0, 1)) : 0;
        this.rear += (up - this.rear) * Math.min(1, dt * 12);

        const pace = this.pace;
        const g = this.gallop;
        const rear = this.rear;
        const ph = this.phase;
        const still = 1 - pace;

        for (const leg of LEGS) {
            const u = (ph + lerp(leg.walk, leg.canter, g)) % 1;
            const ground = lerp(0.62, 0.42, g);      // the share of the cycle the hoof is on the ground
            const reach = (leg.fore ? lerp(0.31, 0.62, g) : lerp(0.33, 0.66, g)) * pace;
            let swing;
            let lift = 0;
            if (u < ground) {
                swing = lerp(-reach, reach, u / ground);
            } else {
                const s = (u - ground) / (1 - ground);
                swing = lerp(reach, -reach, s * s * (3 - 2 * s));
                lift = Math.sin(Math.PI * s) * pace;
            }
            if (leg.fore) {
                // Up on the hind legs the forelegs are tucked and pawing.
                const paw = rear * (0.25 * Math.sin(t * 11 + (leg.side === 'L' ? 0 : 2)));
                this.turn(leg.upper, swing - lift * 0.22 - rear * 0.75 + paw);
                this.turn(leg.knee, lift * lerp(0.95, 1.35, g) + rear * 1.5);
            } else {
                this.turn(leg.upper, swing - lift * 0.3 + rear * 0.3);
                this.turn(leg.knee, lift * 0.55 - rear * 0.12);
                this.turn(leg.hock, -lift * 0.35 + rear * 0.3);
                this.turn(leg.foot, lift * 0.5);
            }
        }

        // The body over the legs: a nod at a walk, a rocking at a canter, breath when it stands.
        const beat = Math.sin(ph * PI2 * 2);
        const rock = Math.sin(ph * PI2 + 0.6);
        const tilt = rear * 0.46;
        this.body.position.y = pace * (lerp(0.012 * beat, 0.07 * rock, g)) + still * 0.006 * Math.sin(t * 1.7) + HIND_Z * -Math.sin(tilt);
        this.body.position.z = HIND_Z * (1 - Math.cos(tilt));       // it goes up about its hind hooves
        this.body.rotation.x = -tilt + pace * g * 0.055 * Math.cos(ph * PI2);

        const look = Math.sin(t * 0.43) * Math.sin(t * 0.19);
        const nod = pace * lerp(0.045 * Math.sin(ph * PI2 * 2 + 0.9), 0.1 * rock, g);
        // Head down into the collar when it pulls, up when it stands.
        this.turn('neck_01', pace * 0.12 * (1 - g) + nod + rear * 0.3);
        this.turn('neck1', nod * 0.7 + still * 0.05 * Math.sin(t * 0.7));
        this.turn('head', -nod * 0.6 + still * 0.09 * look + rear * 0.15);
        const flick = Math.max(0, Math.sin(t * 2.3) * Math.sin(t * 0.71) - 0.72) * 2.4;
        this.turn('earL_01', flick);
        this.turn('earR_01', flick * 0.4);
        const swish = still * 0.2 * Math.sin(t * 1.9) + pace * 0.07 * Math.sin(ph * PI2);
        this.turn('tail_01', pace * 0.06 + g * 0.55, swish * 0.6);
        this.turn('tail3', g * 0.2, swish);
        this.turn('tail_05', 0, swish * 0.8);
    }
}
