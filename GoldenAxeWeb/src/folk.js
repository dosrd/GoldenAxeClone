import * as THREE from 'three';
import { MixamoAnimRetargeter } from './animRetarget.js';
import { Fighter3D, loadCachedModel } from './fighter.js';
import { dressVillager } from './villagers.js';
import { robe } from './robes.js';
import { lightAsFighter } from './render/lights.js';

/**
 * People when nobody is fighting.
 *
 * The clips in the game were recorded for battle: a man walks with his sword before him and stands on
 * his guard. A `Body` is laid over such a clip and says, limb by limb, how somebody holds himself
 * instead: at the crank of a well, with a jar on her head, on his knees in the ashes. A pose is a
 * function of the body and of the seconds it has been held. One fades into the next, and whatever the
 * limbs are doing the body is let down until something of it rests on the ground.
 *
 * Directions and points are in a person's own space: +x to their left, +y up, +z ahead. Where a side is
 * named the first number is *outward* on that side, so one set of numbers serves either arm.
 */

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;
const { sin, cos, PI, min, max, abs, hypot, atan2 } = Math;
export const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const SIDES = [['left', 1], ['right', -1]];
const AXIS_Z = V(0, 0, 1);

const _a = V();
const _b = V();
const _c = V();
const _d = V();
const _e = V();
const _p = V();
const _pole = V();
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();

/** Metres a second each gait covers at its own speed, for somebody whose hips are a metre from the ground. */
const STRIDE = { Stroll: 1.14, Walk: 1.08, Run: 2.6, CivilianRun: 1.93, CivilianJog: 2.5, CivilianFastRun: 5.5 };

// What a knee, an ankle and the toes keep between the bone and the ground, in shin lengths.
const RESTS = [['leftleg', 0.17], ['rightleg', 0.17], ['leftfoot', 0.12], ['rightfoot', 0.12], ['lefttoebase', 0.07], ['righttoebase', 0.07]];
const CHANNELS = ['body', 'arms', 'head'];

// The one clip of an easy walk, which no fight has a use for.
const walks = new MixamoAnimRetargeter();
let learning = null;

/** Load what only these people do. */
export function preloadFolk() {
    learning ||= walks.load('Stroll', 'assets/anims/Brutal_To_Happy_Walking.fbx').catch((err) => {
        learning = null;
        throw err;
    });
    return learning;
}

/** Teach a fighter to walk with his arms at his sides ('Stroll'). */
export async function teachStroll(f, url) {
    await preloadFolk();
    const clips = walks.retargetAllFor(walks.retargetCache.has(url) ? f.model : await loadCachedModel(url), url);
    for (const [name, clip] of clips) f.actions.set(name, f.mixer.clipAction(clip));
}

// ---------------------------------------------------------------------------
/**
 * A hero's cape is cut stiff and rides on the shoulders, which is enough in a fight. Seen close it has to hang:
 * along the back as far as the hips and plumb from there, with a little wind in it.
 */
class Cape {
    constructor(group) {
        this.group = group;
        const { geometry } = group.children[0];
        this.geometry = geometry;
        this.pos = geometry.attributes.position;
        this.rest = this.pos.array.slice();
        this.row = CAPE_ROW;
        this.rows = this.pos.count / this.row;
        this.mid = [];                  // the middle of each row, down the cape
        for (let i = 0; i < this.rows; i++) {
            let z = 0;
            for (let j = 0; j < this.row; j++) z += this.rest[(i * this.row + j) * 3 + 2];
            this.mid.push([this.rest[i * this.row * 3 + 1], z / this.row]);
        }
        this.lean = null;
        this.side = 0;
        this.t = Math.random() * 9;
    }

    /** Find the cape on somebody's back, if there is one. */
    static on(f) {
        const back = f.spine2Bone && f.spine2Bone.children.find((o) => {
            const geo = o.children && o.children.length === 3 && o.children[0].geometry;
            return geo && geo.index && geo.attributes.position.count === CAPE_ROW * 15;
        });
        return back ? new Cape(back) : null;
    }

    update(dt, speed) {
        this.t += dt;
        const down = _a.set(0, -1, 0).applyQuaternion(this.group.getWorldQuaternion(_q).invert());
        const lean = clamp(atan2(down.z, -down.y), -0.7, 1.35) - 0.2 * min(1, speed / 3);
        const side = clamp(atan2(down.x, -down.y), -0.6, 0.6);
        const k = this.lean === null ? 1 : min(1, dt * 7);
        this.lean = (this.lean || 0) + (lean - (this.lean || 0)) * k;
        this.side += (side - this.side) * k;
        const { rest, pos, row, rows, mid } = this;
        const out = pos.array;
        let x = 0;
        let [y, z] = mid[0];
        for (let i = 0; i < rows; i++) {
            const v = i / (rows - 1);
            // Bent forward it lies on the back first; upright or leaning back it falls from the shoulders.
            const free = this.lean > 0 ? 0.94 * ease((v - 0.26) / 0.44) : 0.85 * ease(v / 0.2);
            const a = -this.lean * free - 0.05 * v * sin(this.t * 1.9 - v * 2.6);
            const b = this.side * 0.9 * ease(v / 0.5) + 0.035 * v * sin(this.t * 1.3 - v * 2);
            const ca = cos(a);
            const sa = sin(a);
            const cb = cos(b);
            const sb = sin(b);
            if (i) {
                const dy = mid[i][0] - mid[i - 1][0];
                const dz = mid[i][1] - mid[i - 1][1];
                const ny = dy * ca - dz * sa;
                x -= ny * sb;
                y += ny * cb;
                z += dy * sa + dz * ca;
            }
            for (let j = 0; j < row; j++) {
                const n = (i * row + j) * 3;
                const ry = rest[n + 1] - mid[i][0];
                const rz = rest[n + 2] - mid[i][1];
                const ny = ry * ca - rz * sa;
                out[n] = x + rest[n] * cb - ny * sb;
                out[n + 1] = y + rest[n] * sb + ny * cb;
                out[n + 2] = z + ry * sa + rz * ca;
            }
        }
        pos.needsUpdate = true;
        this.geometry.computeVertexNormals();
    }
}
const CAPE_ROW = 19;        // places across, as characterForge.js cuts them

// ---------------------------------------------------------------------------
export class Body {
    /** @param {Fighter3D} f somebody standing in an ordinary clip */
    constructor(f) {
        this.f = f;
        this.cape = Cape.on(f);
        this.b = {};
        this.bones = [];
        f.model.traverse((o) => {
            if (!o.isBone) return;
            this.bones.push(o);
            const n = MixamoAnimRetargeter.normalizeBoneName(o.name);
            if (!this.b[n]) this.b[n] = o;
            if (/HeadTop_End$/i.test(o.name)) this.crown = o;
        });
        for (const [side, finger] of [['left', f.leftFingerBone], ['right', f.rightFingerBone]]) this.b[`${side}handmiddle1`] ||= finger;
        this.held = this.bones.map(() => new THREE.Quaternion());     // the skeleton as the clip left it
        this.was = this.bones.map(() => new THREE.Quaternion());      // ...and as it was before the pose being laid on
        this.layers = [];
        this.posed = false;
        this.rootQ = new THREE.Quaternion();
        this.gaze = { at: null, k: 0, yaw: 0, pitch: 0, quick: 5 };
        this.holding = [];
        f.root.updateMatrixWorld(true);
        const far = (p, q) => (this.b[p] && this.b[q] ? this.b[p].getWorldPosition(_a).distanceTo(this.b[q].getWorldPosition(_b)) : 0.4);
        this.thigh = far('leftupleg', 'leftleg');
        this.shin = far('leftleg', 'leftfoot');
        this.upper = far('leftarm', 'leftforearm');
        this.fore = far('leftforearm', 'lefthand');
        /** The height of the hips: what a point is measured in to suit a child as well as a man. */
        this.u = this.thigh + this.shin + 0.1 * (this.thigh + this.shin);
    }

    // ---- What it is doing --------------------------------------------------
    /**
     * Take up a pose, in place of the one held on that channel.
     * @param {'body'|'arms'|'head'} channel
     * @param {?(p: Body, t: number, dt: number) => void} fn null lets go of it
     * @param {object} [o] fade: seconds it takes; down: the weight comes off the feet (kneeling, sitting)
     */
    hold(channel, fn, { fade = 0.45, down = false } = {}) {
        for (const l of this.layers) if (l.channel === channel) { l.to = 0; l.fade = max(0.01, fade); }
        if (!fn) return this;
        this.layers.push({ channel, fn, t: 0, k: fade <= 0 ? 1 : 0, to: 1, fade: max(0.01, fade), down });
        this.layers.sort((p, q) => CHANNELS.indexOf(p.channel) - CHANNELS.indexOf(q.channel));
        if (fade <= 0) this.layers = this.layers.filter((l) => l.to === 1 || l.channel !== channel);
        return this;
    }

    /** Turn the head to a place in the world, or back with null. */
    look(at, quick = 5) {
        this.gaze.at = at;
        this.gaze.quick = quick;
        return this;
    }

    /** Walk, jog or run: the clip keeps step with `speed`, so no foot slides. */
    go(gait, speed, fade = 0.3) {
        const own = STRIDE[gait] || 1.1;
        this.f.playAnim(gait, true, clamp(speed / (own * this.u), 0.35, 2.4), fade);
    }

    /** One frame on. The body must be standing where it will be drawn. */
    update(dt) {
        const { f, bones, held } = this;
        if (this.posed) bones.forEach((o, i) => o.quaternion.copy(held[i]));      // hand the skeleton back as the clip left it
        f.mixer.update(dt);
        f.model.position.set(0, 0, 0);
        f.model.rotation.set(0, 0, 0);
        f.bladeAimBlend = 0;
        this.posed = this.layers.length > 0 || this.gaze.at !== null || this.gaze.k > 0.01;
        if (this.posed) {
            bones.forEach((o, i) => held[i].copy(o.quaternion));
            f.root.updateMatrixWorld(true);
            f.root.getWorldQuaternion(this.rootQ);
            const ground = f.root.position.y;
            const stood = this.lowest() - ground;
            let down = 0;
            for (const l of this.layers) {
                l.t += dt;
                l.k = clamp(l.k + (l.to ? dt : -dt) / l.fade, 0, 1);
                const k = ease(l.k);
                if (k <= 0) continue;
                if (l.down) down += (1 - down) * k;
                if (k >= 1) {
                    l.fn(this, l.t, dt);
                    continue;
                }
                bones.forEach((o, i) => this.was[i].copy(o.quaternion));
                const x = f.model.position.x;
                const y = f.model.position.y;
                const z = f.model.position.z;
                l.fn(this, l.t, dt);
                bones.forEach((o, i) => { if (!o.quaternion.equals(this.was[i])) o.quaternion.slerp(this.was[i], 1 - k); });
                f.model.position.set(x + (f.model.position.x - x) * k, y + (f.model.position.y - y) * k, z + (f.model.position.z - z) * k);
                f.root.updateMatrixWorld(true);
            }
            this.layers = this.layers.filter((l) => l.to || l.k > 0);
            this.face(dt);
            if (down > 0) {
                // Standing, the ankles say where the ground is; on the knees, the knees do.
                f.root.updateMatrixWorld(true);
                f.model.position.y += (ground + stood * (1 - down) - this.lowest()) / f.root.scale.y;
            }
        }
        if (f.twistJoints.size) f.twistJoints.update();
        if (f.bowRig) f.updateBowAlignment(false);
        if (f.swordRig) f.updateSwordAlignment(dt);
        if (this.weapon) this.weapon(this);
        if (f.cloak) f.updateCloak(dt);
        if (this.cape) this.cape.update(dt, hypot(f.vel.x, f.vel.z));
        f.tickGear(dt);
        for (const h of this.holding) h(this, dt);
    }

    /** The lowest the knees, ankles or toes come, allowing for what is round the bone. */
    lowest() {
        let low = Infinity;
        for (const [name, pad] of RESTS) if (this.b[name]) low = min(low, this.b[name].getWorldPosition(_a).y - pad * this.shin);
        return Number.isFinite(low) ? low : this.f.root.position.y;
    }

    face(dt) {
        const g = this.gaze;
        const step = min(1, dt * g.quick);
        g.k += ((g.at ? 1 : 0) - g.k) * step;
        if (g.at && this.b.head) {
            const to = this.own(g.at, _c).sub(this.own(this.b.head.getWorldPosition(_d), _d));
            g.yaw += (clamp(atan2(to.x, to.z), -1.25, 1.25) - g.yaw) * step;
            g.pitch += (clamp(-atan2(to.y, hypot(to.x, to.z)), -0.6, 0.7) - g.pitch) * step;
        }
        if (g.k < 0.01) return;
        const { neck, head, spine2 } = this.b;
        for (const [bone, part] of [[spine2, 0.18], [neck, 0.32], [head, 0.5]]) {
            this.f._yawBone(bone, g.yaw * part * g.k, this.rootQ);
            this.f._pitchBone(bone, g.pitch * part * g.k, this.rootQ);
        }
    }

    // ---- For the poses -----------------------------------------------------
    /** A place in the world, in the body's own space. */
    own(at, out = V()) {
        return this.f.root.worldToLocal(out.copy(at));
    }

    /** A point in the body's own space, in the world. */
    world(x, y, z, out = V()) {
        return this.f.root.localToWorld(out.set(x, y, z));
    }

    /** Where a joint is, in the body's own space. */
    at(name, out = V()) {
        return this.b[name] ? this.own(this.b[name].getWorldPosition(out), out) : out.set(0, this.u, 0);
    }

    aim(bone, child, x, y, z, k = 1) {
        this.f._aimBone(this.b[bone], this.b[child], _p.set(x, y, z), this.rootQ, k);
    }

    pitch(bone, a) { this.f._pitchBone(this.b[bone], a, this.rootQ); }
    yaw(bone, a) { this.f._yawBone(this.b[bone], a, this.rootQ); }
    roll(bone, a) { this.f._turnBone(this.b[bone], AXIS_Z, a, this.rootQ); }

    /** Bend the back by `a` in all, spread along it. */
    bow(a, k = 1) {
        this.pitch('spine', a * 0.4 * k);
        this.pitch('spine1', a * 0.35 * k);
        this.pitch('spine2', a * 0.25 * k);
    }

    /** Hang the head by `a`. */
    nod(a) {
        this.pitch('neck', a * 0.42);
        this.pitch('head', a * 0.58);
    }

    leg(side, ux, uy, uz, lx, ly, lz) {
        const s = side === 'left' ? 1 : -1;
        this.aim(`${side}upleg`, `${side}leg`, ux * s, uy, uz);
        this.aim(`${side}leg`, `${side}foot`, lx * s, ly, lz);
    }

    foot(side, x, y, z) {
        this.aim(`${side}foot`, `${side}toebase`, x * (side === 'left' ? 1 : -1), y, z);
    }

    /** Lay an arm along two directions: the upper arm's and the forearm's. */
    arm(side, ux, uy, uz, fx, fy, fz, k = 1) {
        const s = side === 'left' ? 1 : -1;
        this.aim(`${side}arm`, `${side}forearm`, ux * s, uy, uz, k);
        this.aim(`${side}forearm`, `${side}hand`, fx * s, fy, fz, k);
    }

    /** The way the fingers point. */
    fingers(side, x, y, z, k = 1) {
        this.aim(`${side}hand`, `${side}handmiddle1`, x * (side === 'left' ? 1 : -1), y, z, k);
    }

    /** Roll forearm and hand until the palm faces a direction. */
    palm(side, x, y, z, k = 1) {
        const { b } = this;
        const hand = b[`${side}hand`];
        const mid = b[`${side}handmiddle1`];
        const index = b[`${side}handindex1`];
        const little = b[`${side}handpinky1`] || b[`${side}handring1`];
        if (!hand || !mid || !index || !little) return;
        const s = side === 'left' ? 1 : -1;
        const along = mid.getWorldPosition(_a).sub(hand.getWorldPosition(_b)).normalize();
        const now = _c.crossVectors(along, index.getWorldPosition(_b).sub(little.getWorldPosition(_d))).multiplyScalar(s).normalize();
        const want = _d.set(x * s, y, z).applyQuaternion(this.rootQ);
        want.addScaledVector(along, -want.dot(along));
        if (want.lengthSq() < 1e-4) return;
        const angle = atan2(_b.crossVectors(now, want.normalize()).dot(along), now.dot(want)) * k;
        // A wrist turns over in the forearm as much as in the hand.
        const bone = b[`${side}forearm`];
        const fore = _e.copy(hand.getWorldPosition(_b)).sub(bone.getWorldPosition(_c)).normalize();
        this.spin(bone, fore, angle * 0.55);
        this.spin(hand, along, angle * 0.45);
    }

    /** Turn a bone by `angle` about a direction in the world. */
    spin(bone, axis, angle) {
        bone.parent.getWorldQuaternion(_q).invert();
        bone.quaternion.premultiply(_q2.setFromAxisAngle(_p.copy(axis).applyQuaternion(_q).normalize(), angle));
    }

    /** Close a hand: 0 flat, 1 a fist. Rigs without fingers of their own are left as they were made. */
    fist(side, k = 1) {
        const { b } = this;
        const hand = b[`${side}hand`];
        const mid = b[`${side}handmiddle1`];
        const index = b[`${side}handindex1`];
        const little = b[`${side}handpinky1`] || b[`${side}handring1`];
        if (!hand || !mid || !index || !little) return;
        const along = mid.getWorldPosition(V()).sub(hand.getWorldPosition(_b)).normalize();
        const face = V().crossVectors(along, index.getWorldPosition(_b).sub(little.getWorldPosition(_d))).multiplyScalar(side === 'left' ? 1 : -1).normalize();
        const turn = V().crossVectors(along, face).normalize();
        for (const finger of ['index', 'middle', 'ring', 'pinky']) {
            for (let i = 1; i <= 3; i++) {
                const bone = b[`${side}hand${finger}${i}`];
                const next = b[`${side}hand${finger}${i + 1}`];
                if (!bone || !next) break;
                this.f._aimWorld(bone, next, _e.copy(along).applyAxisAngle(turn, k * [0, 1.15, 2.4, 3.1][i] + 0.06), 1);
            }
        }
    }

    /**
     * Put a wrist at a point in the body's own space (x outward), bending the elbow toward `pole`.
     */
    reach(side, x, y, z, pole = null) {
        const s = side === 'left' ? 1 : -1;
        this.reachTo(side, this.world(x * s, y, z, V()), pole);
    }

    /** ...or at a place in the world. */
    reachTo(side, at, pole = null) {
        const s = side === 'left' ? 1 : -1;
        const { b } = this;
        if (!b[`${side}arm`] || !b[`${side}hand`]) return;
        _pole.set(...(pole || [0.75, -1, -0.3]));
        _pole.x *= s;
        this.f._reachLeg(b[`${side}arm`], b[`${side}forearm`], b[`${side}hand`], at, _pole.applyQuaternion(this.rootQ).normalize());
    }

    /** Close a hand round something: the palm goes to `at` (world), the fingers lying along (x, y, z). */
    take(side, at, x, y, z, pole = null) {
        const s = side === 'left' ? 1 : -1;
        const dir = V(x * s, y, z).normalize().applyQuaternion(this.rootQ);
        const palm = this.palmLength(side);
        this.reachTo(side, V().copy(at).addScaledVector(dir, -palm), pole);
        this.fingers(side, x, y, z);
    }

    palmLength(side) {
        const hand = this.b[`${side}hand`];
        const mid = this.b[`${side}handmiddle1`];
        return hand && mid ? hand.getWorldPosition(_a).distanceTo(mid.getWorldPosition(_b)) * 0.8 : 0.08 * this.u;
    }

    /** The middle of a palm, in the world. */
    palmAt(side, out = V()) {
        const hand = this.b[`${side}hand`];
        const mid = this.b[`${side}handmiddle1`];
        if (!hand) return out.copy(this.f.root.position);
        hand.getWorldPosition(out);
        return mid ? out.lerp(mid.getWorldPosition(_a), 0.8) : out;
    }

    /** Move the hips and leave the feet where they stand. */
    shift(x, y, z) {
        const { b, f } = this;
        const legs = SIDES.map(([side, s]) => {
            const foot = b[`${side}foot`];
            return { side, s, at: foot.getWorldPosition(V()), q: foot.getWorldQuaternion(new THREE.Quaternion()) };
        });
        f.model.position.x += x;
        f.model.position.y += y;
        f.model.position.z += z;
        f.root.updateMatrixWorld(true);
        for (const { side, s, at, q } of legs) this.stand(side, at, [0.16 * s, 0, 1], q);
    }

    /** Put a foot down at a place in the world, the knee toward `pole`. */
    stand(side, at, pole, q = null) {
        const { b, f } = this;
        const foot = b[`${side}foot`];
        f._reachLeg(b[`${side}upleg`], b[`${side}leg`], foot, at, _pole.set(...pole).applyQuaternion(this.rootQ).normalize());
        if (q) foot.quaternion.copy(foot.parent.getWorldQuaternion(_q).invert()).multiply(q);
    }

    /** Let the body down until the lowest of these joints is on the ground. */
    land(...joints) {
        const { f } = this;
        f.root.updateMatrixWorld(true);
        let low = Infinity;
        for (const [name, pad] of RESTS) if (joints.includes(name) && this.b[name]) low = min(low, this.b[name].getWorldPosition(_a).y - pad * this.shin);
        if (Number.isFinite(low)) f.model.position.y += (f.root.position.y - low) / f.root.scale.y;
        f.root.updateMatrixWorld(true);
    }

    /** How far the left leg is ahead of the right one, -1 to 1. */
    step() {
        const l = this.at('leftleg', _a).z - this.at('leftupleg', _b).z;
        const r = this.at('rightleg', _a).z - this.at('rightupleg', _b).z;
        return clamp((l - r) / this.thigh, -1, 1);
    }
}

/** Set an object in a hand: its +y lies along `dir` and its +z toward `flat`, both in the body's own space (x outward). */
export function inHand(obj, side, dir, flat = [0, 0, 1], lift = 0) {
    const s = side === 'left' ? 1 : -1;
    return (p) => {
        const y = _a.set(dir[0] * s, dir[1], dir[2]).normalize();
        const z = _b.set(flat[0] * s, flat[1], flat[2]).addScaledVector(y, -_b.dot(y)).normalize();
        const x = _c.crossVectors(y, z);
        obj.quaternion.copy(p.rootQ).multiply(_q.setFromRotationMatrix(_m.makeBasis(x, y, z)));
        p.palmAt(side, obj.position);
        if (lift) obj.position.addScaledVector(_d.copy(y).applyQuaternion(p.rootQ), lift);
    };
}

/** Hold an object as a two-handed hilt: it lies on the line from the left palm through the right. */
export function inBothHands(obj) {
    return (p) => {
        const l = p.palmAt('left', V());
        const r = p.palmAt('right', V());
        const along = r.clone().sub(l);
        if (along.lengthSq() > 0.6 * p.u * p.u) along.set(0, 0.6, 0.8).applyQuaternion(p.rootQ);
        obj.position.copy(r).lerp(l, 0.4);
        obj.quaternion.setFromUnitVectors(_a.set(0, 1, 0), along.normalize());
    };
}

// ---------------------------------------------------------------------------
// Everyday
// ---------------------------------------------------------------------------
const breathe = (t, rate = 1.1) => sin(t * rate);

/** At the windlass of a well: both hands on the crank, the weight going into each turn. `grip` is the middle of its handle. */
export const wind = (grip) => {
    const at = V();
    const side = V();
    return (p) => {
        grip.getWorldPosition(at);
        const h = p.own(at, V());
        const { u } = p;
        const low = clamp((1.3 * u - h.y) / (0.5 * u), 0, 1);
        const far = clamp((h.z / u - 0.45) / 0.5, 0, 1);
        p.shift(0, -0.07 * u * low, (0.05 * far - 0.02) * u);
        p.bow(0.1 + 0.34 * low + 0.2 * far);
        p.nod(0.1 + 0.12 * low);
        for (const [name, s] of SIDES) {
            side.set(0.085 * s, 0, 0).applyQuaternion(p.rootQ).add(at);
            p.take(name, side, -0.12, 0.1, 1, [0.9, -0.8, -0.2]);
            p.palm(name, 0, -1, 0.2);
            p.fist(name, 0.82);
        }
    };
};

/** A jar, carried on the head and steadied with one hand. */
export const jarOnHead = (side = 'right') => (p) => {
    const { u } = p;
    const s = side === 'left' ? 1 : -1;
    p.bow(-0.05);
    const top = crown(p, V());
    p.take(side, p.world(top.x + 0.15 * u * s, top.y + 0.17 * u, top.z + 0.02 * u, V()), -0.35, 0.95, 0.1, [1, -0.15, 0.25]);
    p.palm(side, -1, 0, 0);
    p.fist(side, 0.12);
};

/** The top of the head, in the body's own space. */
export function crown(p, out = V()) {
    if (p.crown) return p.own(p.crown.getWorldPosition(out), out);
    p.at('head', out);
    out.y += 0.21 * p.u;
    return out;
}

/** Sitting on something `seat` metres high, the feet on the ground before it. */
export const sit = ({ seat = 0.36, spread = 0.2, out = 0.5, lean = 0.12, hands = 'knees' } = {}) => (p, t) => {
    const { f, u } = p;
    const hips = p.at('hips', V());
    f.model.position.y += seat + 0.095 * u - hips.y;
    f.root.updateMatrixWorld(true);
    for (const [side, s] of SIDES) {
        const ankle = p.world(spread * u * s * (side === 'left' ? 1 : 1.25), 0.1 * p.shin + 0.03, (out + (side === 'left' ? 0.06 : -0.05)) * u, V());
        p.stand(side, ankle, [0.35 * s, 0.5, 1]);
        p.foot(side, 0.3, -0.42, 1);
    }
    p.bow(lean + 0.015 * breathe(t));
    if (!hands) return;
    for (const [side] of SIDES) {
        if (hands !== 'knees' && hands !== side) continue;
        const knee = p.at(`${side}leg`, V());
        p.reach(side, abs(knee.x) + 0.0 * u, knee.y + 0.075 * u, knee.z - 0.13 * u, [1, -0.3, -0.4]);
        p.fingers(side, -0.15, -0.45, 1);
        p.palm(side, 0, -1, 0);
        p.fist(side, 0.22);
    }
};

/** One hand says it as well. */
export const talk = (side = 'right', rate = 1) => (p, t) => {
    const { u } = p;
    const w = t * rate;
    const beat = 0.5 + 0.5 * sin(w * 2.3 + sin(w * 0.9) * 1.4);
    const open = 0.5 + 0.5 * sin(w * 0.8 + 1);
    const k = ease(0.5 + 0.9 * sin(w * 0.45 + 0.6));
    const y = p.at('spine2', V()).y;
    const hand = p.at(`${side}hand`, V());
    const s = side === 'left' ? 1 : -1;
    const want = V(0.2 + 0.12 * open, (y - 0.1 * u + 0.12 * u * beat) / u, 0.36 + 0.05 * beat).multiplyScalar(u);
    p.reach(side, hand.x * s + (want.x - hand.x * s) * k, hand.y + (want.y - hand.y) * k, hand.z + (want.z - hand.z) * k, [0.8, -1, -0.2]);
    p.palm(side, -0.3, 0.8, 0.2, k);
    p.nod(0.05 * sin(w * 2.3));
};

/** Kneeling on both knees. `sit` goes from upright (0) to back on the heels (1). */
export const onKnees = (p, sit = 0.3, part = 0.14) => {
    for (const [side] of SIDES) {
        p.leg(side, part, -1 + 0.66 * sit, 0.06 + 0.94 * sit, 0.03, -0.07, -1);
        p.foot(side, 0, -0.15, -1);
    }
    p.land('leftleg', 'rightleg', 'lefttoebase', 'righttoebase');
};

/** Grinding corn: on her knees at the mill, the upper stone going round under both hands. `stone` is its middle. */
export const grind = (stone) => (p, t) => {
    const { u } = p;
    const a = t * 4.4;
    onKnees(p, 0.62, 0.2);
    p.bow(0.52 + 0.07 * sin(a));
    p.nod(0.06);
    const at = V(stone.x + cos(a) * 0.1, stone.y + 0.05, stone.z + sin(a) * 0.1);
    for (const [side, s] of SIDES) {
        p.take(side, V(0.07 * s, 0, 0).applyQuaternion(p.rootQ).add(at), -0.2, -0.45, 1, [1, -0.5, -0.5]);
        p.palm(side, 0, -1, 0);
        p.fist(side, 0.45);
    }
};

/** Over the cooking pot, stirring; the other hand keeps the sleeve out of it. `pot` is the middle of its mouth. */
export const stir = (pot) => (p, t) => {
    const { u } = p;
    const a = t * 2.6;
    const hip = p.at('leftupleg', V());
    p.bow(0.2 + 0.03 * sin(a));
    p.nod(0.26);
    const at = V(pot.x + cos(a) * 0.09, pot.y + 0.33, pot.z + sin(a) * 0.09);
    p.take('right', at, 0.1, -0.35, 1, [1, -0.5, -0.2]);
    p.palm('right', -0.4, -0.8, 0);
    p.fist('right', 0.85);
    p.reach('left', abs(hip.x) + 0.12 * u, hip.y + 0.12 * u, 0.02 * u, [1, -0.1, -0.7]);
    p.fingers('left', -0.8, -0.1, 0.5);
    p.fist('left', 0.5);
};

/** Pegging out washing: up to the line, then down to the basket for the next. `line` is a place on it. */
export const hangOut = (line) => (p, t) => {
    const { u } = p;
    const turn = (t % 5.2) / 5.2;
    const dip = ease((turn - 0.56) / 0.14) * (1 - ease((turn - 0.84) / 0.14));
    const slide = 0.16 * sin(t * 1.3) * (1 - dip);
    p.shift(0, -0.12 * u * dip, 0.03 * u * (1 - dip));
    p.bow(0.02 + 0.85 * dip - 0.12 * (1 - dip));
    p.nod(0.3 * dip - 0.24 * (1 - dip));
    for (const [side, s] of SIDES) {
        const up = V(line.x, line.y + 0.01, line.z).add(V((0.17 + (s > 0 ? slide : -slide) * 0.5) * s, 0, 0).applyQuaternion(p.rootQ));
        const low = p.world(0.15 * u * s, 0.42 * u, 0.5 * u, V());
        p.take(side, up.lerp(low, dip), -0.1, 0.7 - 1.4 * dip, 1, [1, -0.6, 0]);
        p.fist(side, 0.6);
    }
};

/** Something heavy on one shoulder, a hand up to hold it there. */
export const shoulderLoad = (side = 'right') => (p) => {
    const { u } = p;
    const s = side === 'left' ? 1 : -1;
    p.roll('spine', 0.05 * s);
    p.bow(0.12);
    const sh = p.at(`${side}arm`, V());
    p.take(side, p.world(sh.x + 0.02 * u * s, sh.y + 0.28 * u, sh.z + 0.2 * u, V()), -0.3, 0.5, -0.5, [1, -0.5, 0.5]);
    p.palm(side, -0.2, 0, -1);
    p.fist(side, 0.2);
};

/** A child on guard: the wooden sword on his shoulder, his chest out. */
export const shoulderSword = () => (p, t) => {
    const { u } = p;
    p.bow(-0.09);
    p.nod(-0.06 + 0.02 * sin(t * 3));
    const sh = p.at('rightarm', V());
    p.take('right', p.world(sh.x - 0.0 * u, sh.y - 0.2 * u, sh.z + 0.24 * u, V()), -0.2, 0.75, 0.5, [0.7, -1, -0.4]);
    p.palm('right', -1, 0, 0.1);
    p.fist('right', 0.9);
};

/** Clapping for somebody. */
export const clap = () => (p, t) => {
    const { u } = p;
    const gap = 0.022 + 0.12 * Math.pow(abs(sin(t * 8.5)), 0.8);
    const y = p.at('spine2', V()).y;
    p.bow(-0.04);
    for (const [side, s] of SIDES) {
        p.take(side, p.world(gap * u * s, y + 0.04 * u, 0.36 * u, V()), -0.1, 0.62, 0.8, [1, -0.8, 0]);
        p.palm(side, -1, 0, 0);
        p.fist(side, 0.06);
    }
};

/** A child with his wooden sword held up in both hands, against something far too big for him. */
export const swordHeldUp = () => (p, t) => {
    const { u } = p;
    const shake = 0.011 * sin(t * 23) + 0.008 * sin(t * 37);
    p.bow(-0.05);
    p.nod(-0.2);
    const sh = p.at('rightarm', V());
    for (const [side, s] of SIDES) {
        const low = side === 'left' ? 0.09 : 0;
        p.take(side, p.world((0.03 * s - 0.02) * u, sh.y + (0.02 - low + shake) * u, sh.z + (0.44 - low * 0.4) * u, V()), -0.25, 0.35, 1, [1, -1, 0]);
        p.fist(side, 0.95);
    }
};

/** Running hand in hand. `ahead` is 1 for the one who is pulled along, -1 for the one who pulls. */
export const pullAlong = (side, ahead = 1) => (p) => {
    const { u } = p;
    p.bow(0.1);
    const sh = p.at(`${side}arm`, V());
    const s = side === 'left' ? 1 : -1;
    p.reach(side, sh.x * s + 0.2 * u, sh.y + (ahead > 0 ? 0.02 : -0.34) * u, sh.z + 0.42 * ahead * u, [0.6, -1, 0]);
    p.fist(side, 0.85);
};

/** Holding something against the chest with one arm. */
export const toChest = (side = 'left', drop = 0) => (p, t) => {
    const { u } = p;
    const chest = p.at('spine2', V());
    p.reach(side, -0.02 * u, chest.y - (0.06 + drop) * u + 0.005 * breathe(t), chest.z + 0.2 * u, [1, -0.9, 0.1]);
    p.fingers(side, -1, 0.2, 0.1);
    p.palm(side, 0, 0, -1);
    p.fist(side, 0.35);
};

/** Walking under a shawl of fear: bent over, the hands bound in front. */
export const bound = (side = 1) => (p, t) => {
    const { u } = p;
    p.bow(0.06 + 0.03 * sin(t * 2.2));
    p.nod(0.3);
    p.yaw('spine1', 0.08 * side * sin(t * 0.9));
    for (const [name, s] of SIDES) {
        p.reach(name, 0.035 * u, 1.0 * u + 0.012 * u * sin(t * 4.1), 0.36 * u, [1, -0.8, -0.2]);
        p.fingers(name, -0.3, -0.1 * s, 1);
        p.fist(name, 0.75);
    }
};

/** Both hands on the bars of a wagon, the face between them. `bars` are two places in the world, left hand first. */
export const atBars = (bars) => (p, t) => {
    p.bow(0.12 + 0.02 * sin(t * 1.7));
    SIDES.forEach(([side], i) => {
        p.take(side, bars()[i], -0.35, 0.35, 1, [0.8, -1, 0]);
        p.fist(side, 0.95);
    });
};

/** An arm out between the bars, toward whatever is being left behind. */
export const reachOut = (bar, far) => (p, t) => {
    p.bow(0.2);
    p.take('left', bar(), -0.35, 0.35, 1, [0.8, -1, 0]);
    p.fist('left', 0.95);
    const at = far();
    at.y += 0.04 * sin(t * 3.1);
    p.reachTo('right', at, [0.5, -1, 0]);
    p.fingers('right', -0.1, 0.1, 1);
    p.palm('right', -0.5, -0.8, 0);
    p.fist('right', 0.1);
};

/** Hands up over the head, bent low: somebody running from the fire. */
export const coverHead = () => (p, t) => {
    const { u } = p;
    p.bow(0.2);
    p.nod(0.2);
    const head = p.at('head', V());
    for (const [side] of SIDES) {
        p.reach(side, 0.14 * u, head.y + (0.2 + 0.02 * sin(t * 9)) * u, head.z + 0.06 * u, [1, 0.1, 0.4]);
        p.fingers(side, -0.9, 0.35, -0.1);
        p.fist(side, 0.25);
    }
};

/** A soldier driving somebody on: an arm thrown out ahead again and again. */
export const driveOn = () => (p, t) => {
    const { u } = p;
    const k = Math.pow(0.5 + 0.5 * sin(t * 4.2), 2);
    p.yaw('spine', 0.25 * k);
    p.bow(0.1 + 0.1 * k);
    p.reach('left', (0.22 - 0.1 * k) * u, (1.15 + 0.2 * k) * u, (0.28 + 0.36 * k) * u, [0.9, -0.8, -0.2]);
    p.fingers('left', -0.1, 0.1, 1);
};

/** A spear, upright in the fist at his side. */
export const spearAtSide = (side = 'right') => (p) => {
    const { u } = p;
    p.reach(side, 0.34 * u, 1.12 * u, 0.2 * u, [0.9, -1, -0.5]);
    p.fingers(side, -0.1, 0.1, 1);
    p.palm(side, -1, 0, 0);
    p.fist(side, 0.95);
};

// ---------------------------------------------------------------------------
// Grief
// ---------------------------------------------------------------------------
/** The short catch of the breath in weeping: 0 at rest, up to 1. */
const sob = (t, seed = 0) => {
    const c = (t * 0.42 + seed) % 1;
    return c < 0.5 ? max(0, sin(c * 2 * PI * 4)) * (1 - c * 2) : 0;
};

/** Standing with the head down and the arms hanging: there is nothing to say. */
export const bowed = ({ deep = 1, seed = 0 } = {}) => (p, t) => {
    p.bow(0.15 * deep + 0.02 * breathe(t) + 0.035 * sob(t, seed));
    p.nod(0.62 * deep);
    for (const [side] of SIDES) p.arm(side, 0.13, -1, 0.1 + 0.08 * deep, 0.0, -1, 0.26);
};

/** A hand over the eyes. */
export const handToEyes = ({ side = 'right', seed = 0 } = {}) => (p, t) => {
    const { u } = p;
    const w = sob(t, seed);
    p.bow(0.2 + 0.05 * w);
    p.nod(0.5);
    const head = p.at('head', V());
    const other = side === 'left' ? 'right' : 'left';
    p.arm(other, 0.13, -1, 0.16, 0.0, -1, 0.3);
    p.take(side, p.world(0, head.y + 0.085 * u, head.z + 0.135 * u, V()), -0.86, 0.5, -0.1, [0.55, -1, 0.35]);
    p.palm(side, 0, 0, -1);
    p.fist(side, 0.16);
};

/** The face buried in both hands. */
export const facesInHands = ({ seed = 0 } = {}) => (p, t) => {
    const { u } = p;
    const w = sob(t, seed);
    p.bow(0.24 + 0.06 * w);
    p.nod(0.46);
    const head = p.at('head', V());
    for (const [side, s] of SIDES) {
        p.take(side, p.world(0.045 * u * s, head.y + 0.045 * u, head.z + 0.145 * u, V()), -0.28, 0.95, 0.02, [0.5, -1, 0.5]);
        p.palm(side, 0, 0, -1);
        p.fist(side, 0.14);
    }
};

/** One hand pressed to the mouth, the other arm held across the body. */
export const handToMouth = ({ side = 'right', seed = 0 } = {}) => (p, t) => {
    const { u } = p;
    const w = sob(t, seed);
    p.bow(0.07 + 0.04 * w);
    p.nod(0.2);
    const head = p.at('head', V());
    const other = side === 'left' ? 'right' : 'left';
    const chest = p.at('spine1', V());
    p.reach(other, -0.1 * u, chest.y + 0.0 * u, chest.z + 0.17 * u, [1, -1, 0.1]);
    p.fingers(other, -1, 0.1, 0.0);
    p.palm(other, 0, 0, -1);
    p.fist(other, 0.3);
    p.take(side, p.world(0, head.y + 0.015 * u, head.z + 0.15 * u, V()), -0.75, 0.66, -0.12, [0.5, -1, 0.3]);
    p.palm(side, 0, 0, -1);
    p.fist(side, 0.2);
};

/** On both knees with the hands open on the thighs, or on the ground in front. */
export const kneelInAshes = ({ ground = 0, seed = 0 } = {}) => (p, t) => {
    const { u } = p;
    const w = sob(t, seed);
    onKnees(p, 0.55 + 0.1 * ground, 0.16);
    p.bow(0.3 + 0.62 * ground + 0.03 * breathe(t) + 0.05 * w);
    p.nod(0.5 - 0.2 * ground);
    for (const [side] of SIDES) {
        const knee = p.at(`${side}leg`, V());
        if (ground > 0.5) {
            p.reach(side, 0.22 * u, 0.09 * u, knee.z + 0.24 * u, [1, -0.1, -0.6]);
            p.fingers(side, -0.1, -0.25, 1);
            p.palm(side, 0, -1, 0);
            p.fist(side, 0.5);
        } else {
            p.reach(side, abs(knee.x) - 0.02 * u, knee.y + 0.12 * u, knee.z - 0.16 * u, [1, -0.5, -0.5]);
            p.fingers(side, -0.3, -0.3, 1);
            p.palm(side, -0.2, 0.9, 0.1);
            p.fist(side, 0.35);
        }
    }
};

/** Down on one knee: the left on the ground, the right foot forward. `sink` leans the weight over it. */
export const onOneKnee = (p, { ahead = 0.46, sink = 0 } = {}) => {
    const { u } = p;
    p.leg('left', 0.1, -1, -0.06 - 0.25 * sink, 0.02, -0.07, -1);
    p.foot('left', 0, -0.15, -1);
    p.land('leftleg', 'lefttoebase');
    const hip = p.at('rightupleg', V());
    p.stand('right', p.world(hip.x - 0.05 * u, 0.12 * p.shin + 0.01, hip.z + ahead * u, V()), [-0.28, 0.25, 1]);
    p.foot('right', 0.12, -0.42, 1);
};

/** On one knee, forehead against the haft of the weapon he has set in the ground (see `planted`). */
export const leanOnWeapon = ({ height = 0.95, ahead = 0.42, seed = 0 } = {}) => (p, t) => {
    const { u } = p;
    onOneKnee(p, { ahead: 0.48, sink: 0.2 });
    p.bow(0.3 + 0.02 * breathe(t) + 0.04 * sob(t, seed));
    p.nod(0.42);
    const top = p.world(0, height * u, ahead * u, V());
    p.take('right', top, -0.35, 0.1, 1, [1, -0.6, 0]);
    p.take('left', top.clone().setY(top.y + 0.1 * u), -0.35, 0.1, 1, [1, -0.6, 0]);
    for (const [side] of SIDES) p.fist(side, 0.9);
};

// ---------------------------------------------------------------------------
// In arms
// ---------------------------------------------------------------------------
/** The weapon lifted to the sky in the right hand. `k` eases it up. */
export const weaponUp = ({ side = 'right' } = {}) => (p, t) => {
    const { f, u } = p;
    const shake = 0.012 * sin(t * 7.5);
    p.bow(-0.1);
    p.nod(-0.16);
    const sh = p.at(`${side}arm`, V());
    p.reach(side, 0.26 * u, sh.y + 0.56 * u + shake * u, sh.z + 0.1 * u, [1, -0.1, 0.2]);
    p.fingers(side, 0.05, 1, 0.25);
    p.fist(side, 1);
    if (side !== 'right' || !f.swordRig) return;
    f.bladeAim.set(-0.07, 1, 0.1).normalize();
    f.bladeFlat.set(0, 0, 1);
    f.bladeAimBlend = 1;
};

/** The weapon held down and away at the side, ready and at rest. */
export const weaponDown = () => (p) => {
    const { f } = p;
    p.arm('right', 0.2, -1, 0.05, 0.12, -1, 0.3);
    p.fist('right', 1);
    f.bladeAim.set(-0.2, -0.82, 0.55).normalize();
    f.bladeFlat.set(1, 0, 0);
    f.bladeAimBlend = 1;
};

/** Stand a hero's own weapon in the earth before him, its grip `height` above the ground and `ahead` of him, in hip heights. */
export function planted(p, { height = null, ahead = 0.42 } = {}) {
    const rig = p.f.swordRig;
    if (!rig || !rig.group) return null;
    const tip = weaponReach(p.f);
    return (body) => {
        const grp = rig.group;
        const lift = height === null ? tip - 0.03 : height * body.u;
        grp.position.set(0, lift, ahead * body.u);
        grp.quaternion.setFromRotationMatrix(_m.makeBasis(_a.set(1, 0, 0), _b.set(0, -1, 0), _c.set(0, 0, -1)));
    };
}

/** How far a weapon goes past its grip. */
export function weaponReach(f) {
    const grp = f.swordRig.group;
    f.root.updateMatrixWorld(true);
    _m.copy(grp.matrixWorld).invert();
    const box = new THREE.Box3();
    const part = new THREE.Box3();
    grp.traverse((o) => {
        if (!o.isMesh || !o.geometry) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        box.union(part.copy(o.geometry.boundingBox).applyMatrix4(_m2.multiplyMatrices(_m, o.matrixWorld)));
    });
    return (box.isEmpty() ? 1 : box.max.y) * grp.scale.y;
}

// ---------------------------------------------------------------------------
// Who they are
// ---------------------------------------------------------------------------
const M = 'assets/models/';
/** The people of Ziklag: whose body each has, and what they wear. */
export const FOLK = {
    mother: { model: 'Elizabeth.glb', scale: 0.98, tint: 0xf6ebd6, redye: true, dress: { scarf: 'wrap', cloth: 0x5f7684, veil: 0xdccba4, trim: 0x8c3a2a } },
    drawer: { model: 'Peasant_Girl.glb', scale: 1.0, tint: 0xf2e4d0, dress: { scarf: 'wrap', cloth: 0x8a5a3c, veil: 0xc9b48a, trim: 0x4a2a1c } },
    bearer: { model: 'Elizabeth.glb', scale: 0.97, tint: 0xeedcc4, redye: true, dress: { scarf: 'wrap', cloth: 0x5f6b4e, veil: 0xb8643c, trim: 0xd8c08a } },
    grandmother: { model: 'Peasant_Girl.glb', scale: 0.95, tint: 0xeadfce, dress: { scarf: 'wrap', cloth: 0x75523a, veil: 0x9c4a34, trim: 0xd8b878 } },
    grinder: { model: 'Elizabeth.glb', scale: 0.96, tint: 0xf0dfc6, redye: true, dress: { scarf: 'wrap', cloth: 0x8f7a52, veil: 0x5c6a74, trim: 0x6e3426 } },
    washer: { model: 'Peasant_Girl.glb', scale: 0.98, tint: 0xecd9c6, dress: { scarf: 'wrap', cloth: 0xa0664a, veil: 0xe0d0ac, trim: 0x3c2a1e } },
    farmer: { model: 'Alex.glb', scale: 1.04, tint: 0xd2bda4, redye: true, dress: { hem: 0.32, sleeve: 0.6, cloth: 0x7c6a4c, scarf: 'open', veil: 0xb79a68, band: 0x3a2418 } },
    elder: { model: 'Alex.glb', scale: 1.02, tint: 0xe4d8c8, redye: true, dress: { hem: 0.14, scarf: 'open', mantle: 0.2, cloth: 0xcbb892, over: 0x5d3a28, veil: 0xd9cbb0 } },
    youth: { model: 'Remy.glb', scale: 0.95, tint: 0xe6dcc8, redye: true, dress: { hem: 0.3, scarf: 'open', cloth: 0xbca67c, veil: 0xe0d4b8, band: 0x3a2418 } },
    girl: { model: 'Amy.glb', scale: 0.72, tint: 0xf8e2d8, redye: true, head: 0.84, dress: { hem: 0.22, sleeve: 0.6, cloth: 0xa8593c } },
    boy: { model: 'Remy.glb', scale: 0.7, tint: 0xecdfca, redye: true, head: 1.18, dress: { hem: 0.36, sleeve: 0.55, cloth: 0x9a7a4a, trim: 0x8c3a2a } },
    // David's men, six hundred of them, of whom we see these.
    spearman: { model: 'Alex.glb', scale: 1.17, tint: 0xd8c8b4, redye: true, dress: { hem: 0.46, sleeve: 0.5, cloth: 0x6b5a44, mantle: 0.34, over: 0x3f3328, scarf: 'open', veil: 0x8e7a5a, band: 0x2a1a12 } },
    warrior: { model: 'Alex.glb', scale: 1.16, tint: 0xd6c6b0, redye: true, dress: { hem: 0.48, sleeve: 0.5, cloth: 0x8a6a48, mantle: 0.4, over: 0x4a2a20 } },
    slinger: { model: 'Remy.glb', scale: 1.14, tint: 0xd8cbb4, redye: true, dress: { hem: 0.48, sleeve: 0.55, cloth: 0x75684c, scarf: 'open', veil: 0xa88a5a, band: 0x3a2418 } },
};

/** Every model the people are made of. */
export const FOLK_MODELS = [...new Set(Object.values(FOLK).map((d) => M + d.model))];

/**
 * Somebody of Ziklag, dressed, standing easy at the origin.
 * @param {object} game
 * @param {keyof FOLK} who
 */
export async function person(game, who) {
    const def = FOLK[who];
    const url = M + def.model;
    const f = new Fighter3D(await loadCachedModel(url), game.retargeter, {
        name: who, role: 'captive', model: url, scale: def.scale, tint: def.tint, renderer: game.renderer,
    });
    dressVillager(f, def);
    robe(f, def.dress);
    lightAsFighter(f.root);          // the robe as well as the body in it
    await teachStroll(f, url);
    f.playAnim('PoseVanguard', true, 0.85 + Math.random() * 0.25, 0);
    f.mixer.update(Math.random() * 8);
    return f;
}

// ---------------------------------------------------------------------------
// What they carry
// ---------------------------------------------------------------------------
const paint = (geo, r, g, b) => {
    const c = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < c.length; i += 3) c.set(typeof r === 'function' ? r(i / 3) : [r, g, b], i);
    geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return geo;
};
const solid = (geos, opts = {}) => {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, ...opts });
    for (const geo of geos) {
        const m = new THREE.Mesh(geo, mat);
        m.castShadow = m.receiveShadow = true;
        g.add(m);
    }
    g.userData.dispose = () => { for (const geo of geos) geo.dispose(); mat.dispose(); };
    return g;
};

/**
 * The wooden sword of a child of Ziklag: a whittled lath, a cross-piece bound on with cord, and a strip
 * of red cloth somebody tied to it. Its grip is at the origin and it points along +y.
 */
export function toySword(world, sooty = false) {
    const t = sooty ? 0.6 : 1;
    const tex = (world && world.tex.weathered_planks) || {};
    const wood = new THREE.MeshStandardMaterial({
        map: tex.map || null, normalMap: tex.nor || null, roughness: 0.9, metalness: 0, vertexColors: true, color: new THREE.Color(2.1 * t, 1.6 * t, 1.05 * t),
    });
    const cord = new THREE.MeshStandardMaterial({ color: new THREE.Color(0x8a7048).multiplyScalar(t), roughness: 1 });
    const cloth = new THREE.MeshStandardMaterial({ color: new THREE.Color(0xa82a1c).multiplyScalar(sooty ? 0.75 : 1), roughness: 0.95, side: THREE.DoubleSide });
    const g = new THREE.Group();
    const add = (geo, mat) => {
        const m = new THREE.Mesh(geo, mat);
        m.castShadow = m.receiveShadow = true;
        g.add(m);
        return m;
    };
    const plain = (geo, shade) => {
        const p = geo.attributes.position;
        const uv = geo.attributes.uv;
        for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * 1.3 + 0.2, p.getY(i) * 0.6 + p.getZ(i) * 1.3);
        paint(geo, (i) => { const k = shade(p.getX(i), p.getY(i)); return [k, k * 0.98, k * 0.94]; });
        geo.computeVertexNormals();
        return geo;
    };
    // The blade: flat, a little wider before the point, with a ridge whittled down the middle.
    const rows = 16;
    const blade = new THREE.CylinderGeometry(1, 1, 1, 8, rows, false);
    const p = blade.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const y = p.getY(i) + 0.5;
        const w = 0.025 * (1 + 0.2 * sin(y * 2.4)) * Math.sqrt(max(0.0006, 1 - Math.pow(y, 9))) * (1 + 0.035 * sin(y * 31));
        p.setXYZ(i, p.getX(i) * w, 0.07 + y * 0.5, p.getZ(i) * 0.0085 * (1 - 0.35 * y) + 0.003 * sin(y * 5));
    }
    add(plain(blade, (x, y) => 0.85 + 0.15 * sin(y * 60) - abs(x) * 5), wood);
    const grip = new THREE.CylinderGeometry(0.0125, 0.0145, 0.15, 8, 3);
    add(plain(grip, () => 0.62), wood);
    const knob = new THREE.SphereGeometry(0.021, 10, 8);
    knob.translate(0, -0.082, 0);
    add(plain(knob, () => 0.7), wood);
    const cross = new THREE.CylinderGeometry(0.0115, 0.0115, 0.17, 7, 4);
    cross.rotateZ(PI / 2);
    const q = cross.attributes.position;
    for (let i = 0; i < q.count; i++) q.setY(i, q.getY(i) * (1 + 0.5 * abs(q.getX(i)) / 0.085) + 0.078 - 0.12 * q.getX(i) ** 2);
    add(plain(cross, () => 0.74), wood);
    for (let i = 0; i < 5; i++) {
        const ring = new THREE.TorusGeometry(0.0155, 0.003, 5, 12);
        ring.rotateX(PI / 2 + (i % 2 ? 0.25 : -0.2));
        ring.translate(0, 0.062 + i * 0.0065, 0);
        add(ring, cord);
    }
    for (const s of [-1, 1]) {
        const tie = new THREE.TorusGeometry(0.02, 0.0032, 5, 12);
        tie.rotateX(PI / 2);
        tie.rotateZ(s * 0.8);
        tie.translate(0, 0.078, 0);
        add(tie, cord);
    }
    // The strip of cloth, knotted under the cross-piece.
    const strip = new THREE.PlaneGeometry(0.026, 0.2, 2, 12);
    strip.translate(0, -0.1, 0);
    const r = strip.attributes.position;
    for (let i = 0; i < r.count; i++) {
        const k = -r.getY(i) / 0.2;
        r.setXYZ(i, r.getX(i) * (1 - 0.25 * k) + 0.02 + 0.035 * k + 0.012 * sin(k * 7), 0.058 - 0.12 * k, 0.017 + 0.03 * sin(k * 4.2) * k + r.getX(i) * 0.5);
    }
    strip.computeVertexNormals();
    g.userData.strip = add(strip, cloth);
    const knot = new THREE.SphereGeometry(0.0145, 8, 6);
    knot.scale(1.25, 0.9, 0.9);
    knot.translate(0.008, 0.058, 0.016);
    add(knot, cloth);
    g.userData.dispose = () => {
        g.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
        for (const m of [wood, cord, cloth]) m.dispose();
    };
    return g;
}

/** A spear: an ash shaft and a leaf of bronze, its middle at the origin, pointing along +y. */
export function spear(len = 2.5) {
    const shaft = new THREE.CylinderGeometry(0.0145, 0.018, len, 8, 6);
    paint(shaft, 0.2, 0.115, 0.055);
    const leaf = new THREE.ConeGeometry(0.052, 0.3, 4, 3);
    leaf.scale(1, 1, 0.26);
    leaf.translate(0, len / 2 + 0.16, 0);
    paint(leaf, 0.5, 0.31, 0.13);
    const socket = new THREE.CylinderGeometry(0.018, 0.024, 0.14, 8);
    socket.translate(0, len / 2 - 0.02, 0);
    paint(socket, 0.36, 0.22, 0.1);
    const g = solid([shaft], {});
    const bronze = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.85 });
    for (const geo of [leaf, socket]) {
        const m = new THREE.Mesh(geo, bronze);
        m.castShadow = true;
        g.add(m);
    }
    const base = g.userData.dispose;
    g.userData.dispose = () => { base(); leaf.dispose(); socket.dispose(); bronze.dispose(); };
    return g;
}

/** A long wooden ladle, held near its top; the bowl is at the end of +y. */
export function ladle() {
    const stick = paint(new THREE.CylinderGeometry(0.011, 0.013, 0.62, 7), 0.28, 0.16, 0.07);
    stick.translate(0, 0.22, 0);
    const bowl = paint(new THREE.SphereGeometry(0.05, 10, 8), 0.24, 0.13, 0.06);
    bowl.scale(1, 0.7, 0.7);
    bowl.translate(0, 0.55, 0);
    return solid([stick, bowl]);
}

/** The peg a hand mill is turned by. */
export function millPeg() {
    const peg = paint(new THREE.CylinderGeometry(0.018, 0.022, 0.2, 8), 0.22, 0.13, 0.06);
    peg.translate(0, 0.02, 0);
    return solid([peg]);
}

/** A sack of grain for a man's shoulder, lying along x, its middle at the origin. */
export function grainSack() {
    const geo = new THREE.CapsuleGeometry(0.17, 0.4, 6, 16);
    geo.rotateZ(PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const sag = 1 + 0.05 * sin(x * 19) + 0.04 * sin(p.getY(i) * 23);
        p.setXYZ(i, x * 1.02, p.getY(i) * 0.86 * sag - 0.3 * x * x, p.getZ(i) * sag);
    }
    geo.computeVertexNormals();
    paint(geo, (i) => { const k = 0.72 + 0.28 * clamp((p.getY(i) + 0.15) / 0.3, 0, 1); return [0.36 * k, 0.26 * k, 0.145 * k]; });
    const tie = new THREE.TorusGeometry(0.075, 0.014, 6, 14);
    tie.rotateY(PI / 2);
    tie.translate(0.36, -0.04, 0);
    paint(tie, 0.2, 0.13, 0.06);
    return solid([geo, tie], { roughness: 1 });
}

/** A jar of the country's red clay with a ring of cloth under it, its foot at the origin. */
export function waterJar(profile, k = 0.8) {
    const geo = new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), 24);
    const p = geo.attributes.position;
    paint(geo, (i) => {
        const h = p.getY(i);
        const band = (h > 0.35 && h < 0.4) || (h > 0.44 && h < 0.46) ? 0.45 : 1;
        const t = band * (0.82 + 0.1 * sin(p.getX(i) * 40 + h * 13)) * (0.62 + 0.38 * min(1, h / 0.22));
        return [0.5 * t, 0.205 * t, 0.095 * t];
    });
    const geos = [geo];
    for (const s of [-1, 1]) {
        const ear = new THREE.TorusGeometry(0.075, 0.016, 6, 12, PI);
        ear.rotateZ(-s * PI / 2);
        ear.translate(s * 0.1, 0.475, 0);
        geos.push(paint(ear, 0.4, 0.16, 0.08));
    }
    const ring = new THREE.TorusGeometry(0.1, 0.032, 8, 18);
    ring.rotateX(PI / 2);
    ring.translate(0, -0.01, 0);
    geos.push(paint(ring, 0.42, 0.33, 0.2));
    const g = solid(geos, { side: THREE.DoubleSide });
    g.scale.setScalar(k);
    return g;
}
