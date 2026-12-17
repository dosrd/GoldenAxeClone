import * as THREE from 'three';

/**
 * The heroes' kick: a round kick, thrown with the whole body.
 *
 * The standing foot swings round until its heel faces the enemy, the hips roll over and the leg goes out straight at
 * hip height, with the body leaning back away from it. The near arm is thrown out over the leg, the far fist stays up
 * at the jaw with the weapon laid back over the shoulder, and the eyes never leave the enemy.
 *
 * No clip was recorded for it. It is four poses, and a way from each into the next: the knee drawn up, the strike, the
 * strike carried through, and the knee drawn back in. Every part of the body goes by its own times (WHEN): the hips
 * lead, the knee follows, and the shin comes last and fastest. Before and after, he is in whatever the clip has him doing.
 *
 * He always turns his chest to the camera, so he kicks with his left leg going right and with his right leg going left.
 * The one is the other in a mirror: directions below are [toward the enemy, up, toward the camera], and `near` is the
 * side of him that is turned to the enemy, the kicking side. The far hand keeps the weapon, whichever hand that is.
 */

export const KICK_DUR = 0.42;      // seconds until he can do something else; by then his foot is on its way down
const SETTLED = 0.52;              // ...and until nothing of it is left in him
const LET_GO = 0.1;                // if he goes straight on to something else
const KNOCKED = 0.2;               // ...or is stopped in the middle of it, with the leg still up
// While the leg is out: from here to here it strikes whoever it meets.
const LIVE_FROM = 0.14;
const LIVE_TO = 0.28;
// How far ahead of him his toes get, in metres: two people come no nearer to each other than 1.4. He steps in for it,
// or back, but no further than this.
const REACH = 1.42;
const STEP = 0.36;

export const kickIsLive = (age) => age > LIVE_FROM && age < LIVE_TO;

// The joints it has in hand, each after the one it hangs from.
const TRUNK = ['hips', 'spine', 'spine1', 'spine2', 'neck', 'head'];
const ARM = ['shoulder', 'arm', 'forearm', 'hand'];
const LEG = ['upleg', 'leg', 'foot'];
const SIDES = ['left', 'right'];
const JOINTS = [...TRUNK, ...SIDES.flatMap((s) => ARM.map((j) => s + j)), ...SIDES.flatMap((s) => LEG.map((j) => s + j))];
/** The bones a body must have to be able to throw it. */
export const KICK_BONES = [...JOINTS, 'lefttoebase', 'righttoebase'];

/**
 * The four poses. Angles in degrees.
 *   trunk   for each joint from the hips to the head: how far it leans away from the enemy, and how far it is turned
 *           from the camera toward him
 *   leg     the kicking leg: where the thigh points, which way the kneecap faces, how far the knee is bent, how far
 *           the toes are pointed
 *   stand   the standing leg: which way its knee faces, how straight it is (1: quite), how far it leans toward the
 *           enemy, and where its toes point
 *   near    the arm on the kicking side: upper arm, forearm, and where the thumb is; `lift` raises its shoulder
 *   far     the other arm: where the wrist is, from the head, in hip heights, and where the elbow points
 *   blade   where the weapon in the far hand points
 */
const DRAWN_UP = {
    trunk: { hips: [16, 28], spine: [13, 32], spine1: [10, 36], spine2: [7, 40], neck: [4, 58], head: [2, 72] },
    leg: { thigh: [0.74, 0.10, 0.66], kneecap: [-0.2, 0.88, 0.42], bend: 112, point: 55 },
    stand: { knee: [0, 0, 1], straight: 0.95, lean: 2, toes: [-0.25, 0, 0.97] },
    near: { arm: [0.42, -0.62, 0.66], fore: [0.62, 0.62, 0.48], thumb: [-0.3, 0.6, 0.7], lift: [4, 4] },
    far: { wrist: [-0.13, -0.18, 0.16], elbow: [-0.6, -0.8, 0.1], lift: [0, 0] },
    blade: [-0.15, 0.98, 0.05],
};
const STRIKE = {
    trunk: { hips: [55, -6], spine: [48, 0], spine1: [38, 5], spine2: [28, 12], neck: [15, 40], head: [4, 70] },
    leg: { thigh: [0.98, 0.15, 0.04], kneecap: [-0.1, 0.42, 0.9], bend: 4, point: 72 },
    stand: { knee: [-0.74, 0, 0.67], straight: 0.985, lean: 5, toes: [-0.94, 0, 0.34] },
    near: { arm: [0.985, 0.08, 0.13], fore: [0.985, 0.14, 0.02], thumb: [0, 0.25, 0.97], lift: [10, 6] },
    far: { wrist: [-0.16, -0.13, 0.10], elbow: [-0.75, -0.6, 0.15], lift: [-3, 0] },
    blade: [-0.82, 0.56, -0.08],
};
// The leg goes on through whoever it has met, and the body gives a little further.
const CARRIED = {
    ...STRIKE,
    trunk: { hips: [58, -10], spine: [52, -3], spine1: [42, 3], spine2: [32, 11], neck: [18, 40], head: [5, 70] },
    leg: { thigh: [0.98, 0.21, -0.03], kneecap: [-0.12, 0.38, 0.92], bend: 3, point: 74 },
    stand: { ...STRIKE.stand, straight: 0.992, lean: 6 },
    near: { arm: [0.985, 0.12, 0.10], fore: [0.985, 0.17, 0.0], thumb: [0, 0.25, 0.97], lift: [12, 8] },
    blade: [-0.87, 0.48, -0.1],
};
const DRAWN_IN = {
    trunk: { hips: [18, 25], spine: [15, 30], spine1: [12, 34], spine2: [9, 38], neck: [6, 55], head: [2, 70] },
    leg: { thigh: [0.80, -0.12, 0.58], kneecap: [0, 0.9, 0.43], bend: 88, point: 45 },
    stand: { knee: [-0.2, 0, 0.98], straight: 0.95, lean: 3, toes: [-0.5, 0, 0.86] },
    near: { arm: [0.5, -0.55, 0.67], fore: [0.6, 0.35, 0.72], thumb: [-0.3, 0.6, 0.7], lift: [3, 4] },
    far: { wrist: [-0.11, -0.24, 0.20], elbow: [-0.6, -0.8, 0.1], lift: [0, 0] },
    blade: [0.1, 0.99, 0.1],
};
const POSES = [DRAWN_UP, STRIKE, CARRIED, DRAWN_IN];

// When each part goes over into each of the poses, and then back into the clip: [from, to] in seconds.
const WHEN = {
    trunk: [[0.00, 0.075], [0.045, 0.140], [0.12, 0.27], [0.27, 0.37], [0.36, 0.52]],
    head: [[0.00, 0.060], [0.050, 0.130], [0.12, 0.27], [0.27, 0.37], [0.36, 0.52]],
    thigh: [[0.00, 0.085], [0.075, 0.140], [0.13, 0.27], [0.28, 0.36], [0.37, 0.50]],
    shin: [[0.00, 0.085], [0.090, 0.150], [0.14, 0.26], [0.255, 0.335], [0.37, 0.50]],
    stand: [[0.00, 0.080], [0.050, 0.140], [0.13, 0.27], [0.30, 0.38], [0.38, 0.52]],
    pivot: [[0.00, 0.070], [0.040, 0.130], [0.13, 0.27], [0.32, 0.40], [0.38, 0.50]],
    near: [[0.00, 0.080], [0.075, 0.145], [0.14, 0.27], [0.27, 0.36], [0.35, 0.48]],
    far: [[0.00, 0.090], [0.060, 0.140], [0.14, 0.28], [0.29, 0.38], [0.36, 0.50]],
    blade: [[0.00, 0.090], [0.060, 0.145], [0.14, 0.28], [0.29, 0.385], [0.37, 0.49]],
};
const BACK = POSES.length;         // the last of those: back into the clip
/** Which of those times each joint goes by, kicking right (1) and left (-1). */
const PART = { 1: partsOf('left', 'right'), [-1]: partsOf('right', 'left') };
function partsOf(near, far) {
    const part = { neck: 'head', head: 'head', [`${near}upleg`]: 'thigh', [`${near}leg`]: 'shin', [`${near}foot`]: 'shin',
        [`${far}upleg`]: 'stand', [`${far}leg`]: 'stand', [`${far}foot`]: 'pivot' };
    for (const n of JOINTS) part[n] ||= TRUNK.includes(n) ? 'trunk' : n.startsWith(near) ? 'near' : 'far';
    return part;
}

const UP = new THREE.Vector3(0, 1, 0);
const AHEAD = new THREE.Vector3(0, 0, 1);      // the way a body faces as it was modelled
const rad = THREE.MathUtils.degToRad;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const ease = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const share = ([from, to], t) => ease((t - from) / (to - from));

const _q = new THREE.Quaternion();
const _q1 = new THREE.Quaternion();
/** Swing the direction `v` toward `to`, by the share `k` of the angle between them. */
const bend = (v, to, k) => v.applyQuaternion(_q.identity().slerp(_q1.setFromUnitVectors(v, to), k));

const _m0 = new THREE.Matrix4();
const _m1 = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();

/** The turn that lays `along` on `to` and brings `face` round as near to `toward` as that allows. */
function turnOnto(along, face, to, toward) {
    const frame = (m, a, b) => {
        _x.copy(a).normalize();
        _y.copy(b).addScaledVector(_x, -b.dot(_x)).normalize();
        return m.makeBasis(_x, _y, _z.crossVectors(_x, _y));
    };
    return new THREE.Quaternion().setFromRotationMatrix(frame(_m1, to, toward).multiply(frame(_m0, along, face).transpose()));
}

export class RoundKick {
    /** `f` must still stand as he was modelled, arms out, facing +z. */
    constructor(f) {
        this.bones = f.kickBones;
        // How each joint lies, and where, in that pose.
        this.rest = {};
        f.root.updateMatrixWorld(true);
        const turned = f.root.getWorldQuaternion(new THREE.Quaternion()).invert();
        for (const n of KICK_BONES) {
            const bone = this.bones[n];
            this.rest[n] = {
                q: bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(turned),
                p: f.root.worldToLocal(bone.getWorldPosition(new THREE.Vector3())),
            };
        }
        this.size = this.rest.hips.p.y;
        this.hangsFrom = {};
        for (const n of JOINTS) this.hangsFrom[n] = JOINTS.find((m) => this.bones[m] === this.bones[n].parent) || null;
        this.poses = { 1: POSES.map((p) => this.lay(p, 1)), [-1]: POSES.map((p) => this.lay(p, -1)) };

        // How far in front of the ball of the standing foot the other toes are, with the leg out
        this.throw = { 1: this.span(1), [-1]: this.span(-1) };

        this.side = 1;
        this.age = SETTLED;                     // seconds since he began
        this.out = 0;                           // how far he has been let go of, 0-1
        this.cut = false;                       // was that in the middle of it?
        this.clip = {};                         // how each joint lies in the world: in the clip, and in the end
        this.now = {};
        this.off = {};                          // the turn from the one to the other
        for (const n of JOINTS) {
            this.clip[n] = new THREE.Quaternion();
            this.now[n] = new THREE.Quaternion();
            this.off[n] = new THREE.Quaternion();
        }
        this.ball = new THREE.Vector3();        // where the ball of the standing foot is, and where it is to go
        this.ballTo = new THREE.Vector3();
        this.floor = 0;                         // how high he stood as he began
        this.grip = 0.2;                        // metres between his hands on the hilt
        this.bladeFrom = new THREE.Vector3(0, 1, 0);        // where the weapon points as he begins
        this.t = {
            q: new THREE.Quaternion(), off: new THREE.Quaternion(), above: new THREE.Quaternion(), rootQ: new THREE.Quaternion(), inv: new THREE.Quaternion(),
            pelvis: new THREE.Vector3(), hip: new THREE.Vector3(), ankle: new THREE.Vector3(), from: new THREE.Vector3(), a: new THREE.Vector3(),
            b: new THREE.Vector3(), c: new THREE.Vector3(), d: new THREE.Vector3(), blade: new THREE.Vector3(),
        };
    }

    /** From joint `a` to joint `b`, as modelled. */
    reach(a, b) {
        return this.rest[b].p.clone().sub(this.rest[a].p);
    }

    /** Work a pose out for this body, kicking toward +x (`side` 1) or -x (-1): how every joint lies in the world. */
    lay(pose, side) {
        const near = side > 0 ? 'left' : 'right';
        const far = side > 0 ? 'right' : 'left';
        const way = ([t, u, c]) => new THREE.Vector3(t * side, u, c).normalize();
        const turn = {};
        for (const n of TRUNK) {
            const [lean, round] = pose.trunk[n].map(rad);
            turn[n] = turnOnto(UP, AHEAD, way([-Math.sin(lean), Math.cos(lean), 0]), way([Math.sin(round), 0, Math.cos(round)]));
        }

        // The kicking leg. The shin folds away from the kneecap, and the toes are pointed on from the shin.
        const { thigh, kneecap, bend, point } = pose.leg;
        const along = way(thigh);
        const cap = way(kneecap).addScaledVector(along, -way(kneecap).dot(along)).normalize();
        const b = rad(bend);
        const shin = along.clone().multiplyScalar(Math.cos(b)).addScaledVector(cap, -Math.sin(b));
        const front = along.clone().multiplyScalar(Math.sin(b)).addScaledVector(cap, Math.cos(b));
        const p = rad(point);
        const toes = front.clone().multiplyScalar(Math.cos(p)).addScaledVector(shin, Math.sin(p));
        const instep = front.clone().multiplyScalar(Math.sin(p)).addScaledVector(shin, -Math.cos(p));
        turn[`${near}upleg`] = turnOnto(this.reach(`${near}upleg`, `${near}leg`), AHEAD, along, cap);
        turn[`${near}leg`] = turnOnto(this.reach(`${near}leg`, `${near}foot`), AHEAD, shin, front);
        turn[`${near}foot`] = turnOnto(AHEAD, UP, toes, instep);

        // The standing leg, near enough: where exactly it goes depends on where the foot is (see stand).
        const s = pose.stand;
        const down = way([-Math.sin(rad(s.lean)), -Math.cos(rad(s.lean)), 0]);
        turn[`${far}upleg`] = turnOnto(this.reach(`${far}upleg`, `${far}leg`), AHEAD, down, way(s.knee));
        turn[`${far}leg`] = turnOnto(this.reach(`${far}leg`, `${far}foot`), AHEAD, down, way(s.knee));
        turn[`${far}foot`] = turnOnto(AHEAD, UP, way(s.toes), UP);

        // Shoulders ride on the chest, raised and brought forward by `lift`.
        const shoulder = (which, [lift, forward]) => {
            const sign = which === 'left' ? 1 : -1;
            turn[`${which}shoulder`] = turn.spine2.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -sign * rad(forward), sign * rad(lift))));
        };
        // An arm from the way its two halves point. The elbow bends toward `crease`; the forearm shares the turn of the hand.
        const arm = (which, upper, fore, thumb) => {
            const out = AHEAD;
            const crease = fore.clone().addScaledVector(upper, -fore.dot(upper));
            if (crease.lengthSq() < 0.02) crease.copy(thumb);
            crease.normalize();
            const inner = upper.clone().multiplyScalar(-fore.dot(crease)).addScaledVector(crease, fore.dot(upper)).normalize();
            const grip = thumb.clone().addScaledVector(fore, -thumb.dot(fore)).normalize();
            turn[`${which}arm`] = turnOnto(this.reach(`${which}arm`, `${which}forearm`), out, upper, crease);
            turn[`${which}forearm`] = turnOnto(this.reach(`${which}forearm`, `${which}hand`), out, fore, inner.add(grip));
            turn[`${which}hand`] = turnOnto(this.reach(`${which}forearm`, `${which}hand`), out, fore, grip);
        };
        shoulder(near, pose.near.lift);
        shoulder(far, pose.far.lift);
        arm(near, way(pose.near.arm), way(pose.near.fore), way(pose.near.thumb));

        // The far fist goes to its place by the jaw, whatever the length of the arm: that needs the body put together.
        const at = { hips: new THREE.Vector3() };
        for (const n of [...TRUNK.slice(1), `${far}shoulder`, `${far}arm`]) {
            const from = this.hangsFrom[n];
            at[n] = this.reach(from, n).applyQuaternion(turn[from]).add(at[from]);
        }
        const [t, u, c] = pose.far.wrist;
        const wrist = new THREE.Vector3(t * side, u, c).multiplyScalar(this.size).add(at.head).sub(at[`${far}arm`]);
        const l1 = this.reach(`${far}arm`, `${far}forearm`).length();
        const l2 = this.reach(`${far}forearm`, `${far}hand`).length();
        const d = THREE.MathUtils.clamp(wrist.length(), Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.99);
        wrist.normalize();
        const half = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
        const pole = way(pose.far.elbow);
        const elbow = pole.addScaledVector(wrist, -pole.dot(wrist)).normalize().multiplyScalar(Math.sqrt(Math.max(0, l1 * l1 - half * half))).addScaledVector(wrist, half);
        const blade = way(pose.blade);
        arm(far, elbow.clone().normalize(), wrist.multiplyScalar(d).sub(elbow).normalize(), blade);

        const world = {};
        for (const n of JOINTS) world[n] = turn[n].multiply(this.rest[n].q);
        return { world, blade, straight: s.straight, lean: rad(s.lean) };
    }

    /** See `throw`: from toes to ankle to hip, over, and out along the other leg. */
    span(side) {
        const near = side > 0 ? 'left' : 'right';
        const far = side > 0 ? 'right' : 'left';
        const { world, straight, lean } = this.poses[side][1];
        const go = (a, b, by = a) => this.reach(a, b).applyQuaternion(this.rest[by].q.clone().invert()).applyQuaternion(world[by]).x * side;
        const leg = this.reach(`${far}upleg`, `${far}leg`).length() + this.reach(`${far}leg`, `${far}foot`).length();
        return go(`${far}toebase`, `${far}foot`, `${far}foot`) + Math.sin(lean) * straight * leg + go(`${far}upleg`, `${near}upleg`, 'hips')
            + go(`${near}upleg`, `${near}leg`) + go(`${near}leg`, `${near}foot`) + go(`${near}foot`, `${near}toebase`);
    }

    /** Is there anything of a kick in him? */
    get on() {
        return this.age < SETTLED && this.out < 1;
    }

    /** He is about to kick. */
    begin(f) {
        this.age = 0;
        this.out = 0;
        this.side = f.facingRight ? 1 : -1;
        const far = this.side > 0 ? 'right' : 'left';
        // The foot he will stand on is wherever it is. The kick is thrown over it, so it comes up under him if it is too
        // far behind; he is still going forward as he throws it.
        const glide = f.vel.x * 0.11;
        this.bones[`${far}toebase`].getWorldPosition(this.ball).sub(f.root.position);
        const is = (this.ball.x - glide) * this.side;
        const best = REACH - this.throw[this.side];
        const step = THREE.MathUtils.clamp(THREE.MathUtils.clamp(is, best, best + 0.1) - is, -STEP, STEP);
        this.ballTo.set(this.ball.x + step * this.side, this.rest[`${far}toebase`].p.y, THREE.MathUtils.clamp(this.ball.z, 0.06, 0.26));
        this.ball.add(f.pos);
        this.ballTo.add(f.pos);
        this.floor = f.pos.y;
        const { lLoc, rLoc } = f._swordTmp;
        this.grip = THREE.MathUtils.clamp(lLoc.distanceTo(rLoc), 0.1, 0.34);
        if (f.swordRig) this.bladeFrom.set(0, 1, 0).applyQuaternion(f.swordRig.group.getWorldQuaternion(this.t.q));
    }

    /** Pose him. Whatever else he is doing has posed him already: that is what he comes from and goes back to. */
    pose(f, dt) {
        this.age += dt;
        if (f.state !== 'KICK') this.out = Math.min(1, this.out + dt / (this.cut ? KNOCKED : LET_GO));
        else this.cut = this.age < KICK_DUR - 0.05;
        const time = this.age;
        const left = 1 - ease(this.out);               // how much of it is still his own
        const { bones, rest, clip, now, t } = this;
        const side = this.side;
        const far = side > 0 ? 'right' : 'left';
        const poses = this.poses[side];

        f.root.getWorldQuaternion(t.rootQ);
        t.inv.copy(t.rootQ).invert();
        bones.hips.parent.getWorldQuaternion(t.above);
        for (const n of JOINTS) {
            const from = this.hangsFrom[n];
            clip[n].multiplyQuaternions(from ? clip[from] : t.above, bones[n].quaternion);
            const when = WHEN[PART[side][n]];
            now[n].copy(clip[n]);
            for (let k = 0; k < BACK; k++) now[n].slerp(poses[k].world[n], share(when[k], time));
            this.backToClip(n, left * (1 - share(when[BACK], time)));
        }
        this.stand(f, time, left, dt, far);

        for (const n of JOINTS) {
            const from = this.hangsFrom[n];
            bones[n].quaternion.multiplyQuaternions(t.q.copy(from ? now[from] : t.above).invert(), now[n]);
        }

        // The weapon: in the far hand alone, for as long as the near one is off it. It goes by way of these poses and not
        // by the turning of the hand, up past his head and back and home again the same way.
        const w = WHEN.blade;
        t.blade.copy(this.bladeFrom);
        for (let k = 0; k < BACK; k++) bend(t.blade, poses[k].blade, share(w[k], time));
        bend(t.blade, this.bladeFrom, share(w[BACK], time));
        const held = left * (1 - share([0.46, SETTLED], time));
        if (f.bladeAimBlend === 0) {                           // unless what he does next has a use for it
            f.bladeAim.copy(t.blade).applyQuaternion(t.inv);
            f.bladeFlat.copy(AHEAD).applyQuaternion(t.inv).multiplyScalar(share(w[0], time) * (1 - share(w[BACK], time)));      // its flat to the camera
            f.bladeAimBlend = held;
        }
        f.offHandHold = side < 0 ? Math.min(held, ease(time / 0.04)) : 0;
        f.offHandGrip = this.grip;
        // A bow is in the left hand whichever way he kicks. Thrown out over the leg it is held level, and flat, as that
        // fist is: upright, it would have the arrow in his own shin.
        if (side > 0) {
            f.bowAim.set(1, 0.06, 0.04).normalize().applyQuaternion(t.inv);
            f.bowCant = rad(62);
            f.bowAimBlend = left * share(WHEN.near[0], time) * (1 - share(WHEN.near[BACK], time));
        }
    }

    /** Leave joint `n` only the share `k` of its turn away from the clip. */
    backToClip(n, k) {
        const { t } = this;
        const off = t.q.copy(this.now[n]).multiply(t.off.copy(this.clip[n]).invert());
        // Both may be moving, so which way round is the shorter can change half-way: it goes on the way it began.
        if (k === 1 ? off.w < 0 : off.dot(this.off[n]) < 0) off.set(-off.x, -off.y, -off.z, -off.w);
        this.off[n].copy(off);
        if (k === 1) return;
        const half = Math.acos(THREE.MathUtils.clamp(off.w, -1, 1));
        const of = Math.sin(half);
        if (of > 1e-4) off.set(off.x * Math.sin(half * k) / of, off.y * Math.sin(half * k) / of, off.z * Math.sin(half * k) / of, Math.cos(half * k));
        this.now[n].copy(this.clip[n]).premultiply(off);
    }

    /** Put the body over the standing foot and stand on it. */
    stand(f, time, left, dt, far) {
        const { rest, now, t } = this;
        const poses = this.poses[this.side];
        const [hipN, kneeN, footN, toeN] = [`${far}upleg`, `${far}leg`, `${far}foot`, `${far}toebase`];
        const turned = (n, v) => v.applyQuaternion(t.q.copy(rest[n].q).invert()).applyQuaternion(now[n]);     // from as modelled to as he is now

        // The ball of the foot steps up under him and stays there, and the heel swings round it; at the end it goes back
        // into the stance. The pose is set before the body is moved on this frame, hence the allowance.
        const w = WHEN.pivot;
        const stepped = share([0.0, 0.1], time);
        const ball = t.a.copy(this.ball).lerp(this.ballTo, stepped);
        ball.y += Math.sin(Math.PI * clamp01(time / 0.1)) * Math.min(0.05, 0.25 * Math.hypot(this.ballTo.x - this.ball.x, this.ballTo.z - this.ball.z));
        ball.x -= f.vel.x * dt;
        ball.z -= f.vel.z * dt;
        ball.y += f.pos.y - this.floor;        // should he go over an edge, he does not hang there
        const home = 1 - left * (1 - share(w[BACK], time));

        // Up on the ball of the foot while it turns
        const heel = left * (0.34 * Math.sin(Math.PI * clamp01(time / 0.15)) + 0.22 * Math.sin(Math.PI * clamp01((time - w[BACK - 1][0]) / (w[BACK][1] - w[BACK - 1][0]))));
        t.c.set(1, 0, 0).applyQuaternion(t.q.copy(rest[footN].q).invert().premultiply(now[footN]));
        now[footN].premultiply(t.q.setFromAxisAngle(t.c, heel));
        const ankle = t.ankle.copy(ball).sub(turned(footN, t.b.copy(rest[toeN].p).sub(rest[footN].p)));

        // Where the clip has the hips and that ankle
        const pelvis0 = this.bones.hips.getWorldPosition(t.from);
        if (home > 0) {
            this.bones[footN].getWorldPosition(t.b);
            const lift = Math.sin(Math.PI * home) * Math.min(0.05, 0.3 * Math.hypot(t.b.x - ankle.x, t.b.z - ankle.z));
            ankle.lerp(t.b, home).y += lift;
        }

        // The hip over the foot, as far as each pose has it, and the body hung on that hip
        const l1 = rest[kneeN].p.distanceTo(rest[hipN].p);
        const l2 = rest[footN].p.distanceTo(rest[kneeN].p);
        const offset = turned('hips', t.c.copy(rest[hipN].p).sub(rest.hips.p));
        const pelvis = t.pelvis.copy(pelvis0);
        for (let k = 0; k < BACK; k++) {
            const { straight, lean } = poses[k];
            t.d.set(Math.sin(lean) * this.side, Math.cos(lean), 0).multiplyScalar((l1 + l2) * straight).add(ankle).sub(offset);
            pelvis.lerp(t.d, share(WHEN.stand[k], time));
        }
        pelvis.lerp(pelvis0, 1 - left * (1 - share(WHEN.stand[BACK], time)));
        // Never further from the foot than the leg is long
        const hip = t.hip.copy(pelvis).add(offset);
        const far2 = hip.distanceTo(ankle);
        const most = (l1 + l2) * 0.997;
        if (far2 > most) {
            t.d.copy(ankle).sub(hip).multiplyScalar(1 - most / far2);
            hip.add(t.d);
            pelvis.add(t.d);
        }
        f.model.position.add(t.d.copy(pelvis).sub(pelvis0).applyQuaternion(t.inv));

        // Bend the knee the way it faces
        const to = t.d.copy(ankle).sub(hip);
        const d = Math.max(to.length(), Math.abs(l1 - l2) + 1e-3);
        to.normalize();
        const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
        const out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
        const pole = turned(hipN, t.b.copy(AHEAD));
        const knee = pole.addScaledVector(to, -pole.dot(to)).normalize().multiplyScalar(out).addScaledVector(to, along);
        const point = (n, next, dir) => {
            const is = turned(n, t.c.copy(rest[next].p).sub(rest[n].p)).normalize();
            now[n].premultiply(t.q.setFromUnitVectors(is, dir.normalize()));
        };
        to.multiplyScalar(d).sub(knee);
        point(hipN, kneeN, knee);
        point(kneeN, footN, to);
    }
}
