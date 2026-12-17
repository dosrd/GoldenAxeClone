import * as THREE from 'three';
import { MixamoAnimRetargeter } from './animRetarget.js';

/**
 * The champion at the fire in the night vigil (see interlude.js): kneeling in prayer with their
 * weapon set in the ground before them, and then, at Amen, rising with it in their hand.
 *
 * Neither move has a motion-capture clip. Both are posed on the skeleton every frame from limb
 * directions and the bones' own lengths, so they fit every champion's rig and proportions. Lengths
 * below are for a champion whose shoulders are 1.42 m from the ground, and are scaled to each one.
 *
 * Positions and directions are in the warrior's own space: +z ahead, +y up, +x to their left.
 */

const BONE_NAMES = [
    'hips', 'spine', 'spine1', 'spine2', 'neck', 'head',
    'leftupleg', 'leftleg', 'leftfoot', 'lefttoebase', 'rightupleg', 'rightleg', 'rightfoot', 'righttoebase',
    'leftarm', 'leftforearm', 'lefthand', 'lefthandmiddle1', 'rightarm', 'rightforearm', 'righthand', 'righthandmiddle1',
];
const FINGER = /^(left|right)hand(thumb|index|middle|ring|pinky)\d$/;
const SHOULDER = 1.42;
const PALM = 0.52;            // how far from the wrist to the knuckle a haft lies in the hand, as in Fighter3D

// What happens when, in seconds from Amen.
const T = {
    grip: 0.62,               // the hand closes on the weapon
    pull: 0.95,               // the weapon leaves the earth
    up: 1.62,                 // on their feet
    cry: 2.1,                 // the blade stands against the sky: "Ready!"
    end: 3.7,
};
export const RISE = T;

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const _rootQ = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _box = new THREE.Box3();
const _dir = v3();
const _t1 = v3();
const _t2 = v3();
const _clasp = v3();
const _shoulder = v3();
const _elbow = v3();
const _wrist = v3();
const _n = v3();
const _pole = v3();
const _x = v3();
const _y = v3();
const _z = v3();
const _palmR = v3();
const _palmL = v3();
const _handR = v3();
const _handL = v3();
const _blade = v3();
const _flat = v3();

const lerp = THREE.MathUtils.lerp;
/** 0 before `a`, 1 after `b`, with a soft start and stop. */
const ease = (a, b, t) => {
    const k = Math.max(0, Math.min(1, (t - a) / (b - a)));
    return k * k * (3 - 2 * k);
};
/** The same, pushing off hard and arriving gently. */
const spring = (a, b, t) => {
    const k = Math.max(0, Math.min(1, (t - a) / (b - a)));
    return 1 - (1 - k) ** 3 * (1 + 2.2 * k);
};

export class VigilWarrior {
    /**
     * @param {Fighter3D} fighter
     * @param {{kneel: THREE.Vector3, fire: THREE.Vector3}} place
     * @param {(x: number, z: number) => number} heightFn
     */
    constructor(fighter, { kneel, fire }, heightFn) {
        const f = this.f = fighter;
        this.root = f.root;
        this.heightFn = heightFn;
        this.drop = null;         // how far the body is let down for the knees to reach the ground
        this.from = null;         // the kneeling pose the rise starts out from
        this.unit = 1;

        // Facing the fire, turned a little toward the camera so the bowed head and hands can be seen.
        const yaw = Math.atan2(fire.x - kneel.x, fire.z - kneel.z) - 0.34;
        f.setPosition(kneel.x, kneel.y, kneel.z);
        f.currentYaw = yaw;
        f.root.rotation.y = yaw;

        // The bow is put away; the blade is in the earth until it is taken up (see plantWeapon).
        if (f.isArcherHero) f.setArcherCombatMode(true);
        else f.setSwordSheathed(false);

        this.bones = {};
        this.fingers = [];
        f.model.traverse((obj) => {
            if (!obj.isBone) return;
            const name = MixamoAnimRetargeter.normalizeBoneName(obj.name);
            if (BONE_NAMES.includes(name) && !this.bones[name]) this.bones[name] = obj;
            if (FINGER.test(name)) this.fingers.push({ bone: obj, open: null, closed: null });
        });

        // How these hands hold this weapon, from the champion's own fighting stance.
        f.playAnim('Idle', true, 1.0, 0);
        f.mixer.update(0.4);
        f.root.updateMatrixWorld(true);
        f.updateSwordAlignment(0);
        this.haftInHand = f._swordHandLocalDir.clone();
        for (const r of this.fingers) r.closed = r.bone.quaternion.clone();

        // A calm standing pose with open hands is what both moves are laid over; it is held still.
        f.playAnim(f.actions.has('PoseBlade') ? 'PoseBlade' : 'Idle', true, 1.0, 0);
        f.mixer.update(0.4);
        if (f.currentAction) f.currentAction.paused = true;
        for (const r of this.fingers) r.open = r.bone.quaternion.clone();
        this.base = Object.values(this.bones).map((bone) => [bone, bone.quaternion.clone()]);
        this.measureStand();

        this.kneel(0);
        this.plantWeapon();
    }

    /** A bone's position in the warrior's own space. */
    local(bone, out) {
        return this.f.root.worldToLocal(bone.getWorldPosition(out));
    }

    /** Back to the calm standing pose, with the body let down by `drop` and moved ahead by `ahead`. */
    reset(drop, ahead = 0) {
        for (const [bone, q] of this.base) bone.quaternion.copy(q);
        this.f.model.position.set(0, -drop, ahead);
        this.f.root.updateMatrixWorld(true);
        return this.f.root.getWorldQuaternion(_rootQ);
    }

    /** How this champion stands: the height of the ankles, the set of the feet, the length of the limbs. */
    measureStand() {
        const B = this.bones;
        const rootQ = this.reset(0);
        this.stand = { hip: {}, ankle: {}, footQ: {} };
        for (const side of ['left', 'right']) {
            if (!B[`${side}upleg`] || !B[`${side}foot`]) continue;
            this.stand.hip[side] = this.local(B[`${side}upleg`], v3());
            this.stand.ankle[side] = this.local(B[`${side}foot`], v3());
            this.stand.footQ[side] = _q.copy(rootQ).invert().multiply(B[`${side}foot`].getWorldQuaternion(_q2)).clone();
        }
        if (B.rightarm) this.unit = this.local(B.rightarm, _t1).y / SHOULDER;
    }

    // =====================================================================
    // Kneeling
    // =====================================================================
    /**
     * Kneeling on both knees, back bowed, head down, hands together before the chest.
     * @param {number} breath -1..1, the slow rise and fall of breathing
     */
    kneel(breath) {
        const f = this.f;
        const B = this.bones;
        if (!B.leftupleg || !B.rightupleg) return;
        const rootQ = this.reset(this.drop ?? 0);

        // Legs: thighs straight down to the knees, shins laid back along the ground, feet flat behind.
        for (const [side, s] of [['left', 1], ['right', -1]]) {
            f._aimBone(B[`${side}upleg`], B[`${side}leg`], _dir.set(0.13 * s, -1, 0.1), rootQ, 1);
            f._aimBone(B[`${side}leg`], B[`${side}foot`], _dir.set(0.03 * s, -0.05, -1), rootQ, 1);
            f._aimBone(B[`${side}foot`], B[`${side}toebase`], _dir.set(0, -0.15, -1), rootQ, 1);
        }
        this.bow(1, breath, rootQ);

        // Hands: the wrists are brought together in front of the breastbone, fingers pointing up.
        if (this.hasArms()) {
            const upper = this.local(B.leftarm, _t1).distanceTo(this.local(B.leftforearm, _t2));
            _clasp.copy(this.local(B.leftarm, _t1)).add(this.local(B.rightarm, _t2)).multiplyScalar(0.5);
            // An arm's upper length below the shoulders, and out from the chest rather than from the
            // shoulders, which the bowed back carries forward by a different amount on every build.
            if (B.spine2) _clasp.z = this.local(B.spine2, _t1).z;
            _clasp.y -= 1.0 * upper;
            _clasp.z += 0.78 * upper + breath * 0.004;
            for (const [side, s] of [['left', 1], ['right', -1]]) {
                _wrist.copy(_clasp);
                _wrist.x += 0.13 * upper * s;                      // a palm's thickness to its own side
                this.reachArm(side, _wrist, _pole.set(0.8 * s, -1, -0.1), _dir.set(-0.16 * s, 0.9, 0.42), rootQ);
            }
        }
        this.closeHands(0, 0);
        if (f.twistJoints && f.twistJoints.size) f.twistJoints.update();

        // Set the knees on the ground. Measured once: breathing does not move the legs.
        if (this.drop === null) {
            f.root.updateMatrixWorld(true);
            const shin = B.leftleg && B.leftfoot ? B.leftleg.getWorldPosition(_t1).distanceTo(B.leftfoot.getWorldPosition(_t2)) : 0.42;
            let low = Infinity;
            for (const [name, pad] of [['leftleg', 0.17], ['rightleg', 0.17], ['leftfoot', 0.12], ['rightfoot', 0.12], ['lefttoebase', 0.07], ['righttoebase', 0.07]]) {
                if (B[name]) low = Math.min(low, B[name].getWorldPosition(_t1).y - pad * shin);
            }
            this.drop = Number.isFinite(low) ? low - f.root.position.y : 0;
            f.model.position.y = -this.drop;
        }
    }

    /** Back and head bowed by `k` (1 in prayer, 0 upright, below 0 chest out and chin up). */
    bow(k, breath, rootQ, head = k) {
        const f = this.f;
        const B = this.bones;
        f._pitchBone(B.spine, 0.15 * k + breath * 0.012, rootQ);
        f._pitchBone(B.spine1, 0.08 * k, rootQ);
        f._pitchBone(B.spine2, 0.07 * k + breath * 0.012, rootQ);
        f._pitchBone(B.neck, 0.18 * head, rootQ);
        f._pitchBone(B.head, 0.27 * head - breath * 0.02, rootQ);
    }

    /** How high the point of the blade is when it is held up, in metres; a broad axe head, tilted, stands higher still. */
    get bladeTop() {
        return 1.71 * this.unit + (this.planted ? this.planted.tip + 0.3 * this.planted.half : 1);
    }

    hasArms() {
        const B = this.bones;
        return Boolean(B.leftarm && B.rightarm && B.leftforearm && B.rightforearm && B.lefthand && B.righthand);
    }

    closeHands(left, right) {
        for (const { bone, open, closed } of this.fingers) {
            const k = /left/i.test(bone.name) ? left : right;
            bone.quaternion.copy(open).slerp(closed, k);
        }
    }

    /**
     * Two-bone reach: bend `mid` so that `end` lands on `target`, the joint between them held toward `pole`.
     * @returns {number} how far short of the target the limb stayed
     */
    reach(top, mid, end, target, pole, rootQ) {
        const f = this.f;
        this.local(top, _shoulder);
        const l1 = _shoulder.distanceTo(this.local(mid, _t1));
        const l2 = this.local(mid, _t1).distanceTo(this.local(end, _t2));
        _n.subVectors(target, _shoulder);
        const want = _n.length();
        const dist = THREE.MathUtils.clamp(want, Math.abs(l1 - l2) + 0.005, l1 + l2 - 0.005);
        _n.normalize();
        const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
        const out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
        pole.addScaledVector(_n, -pole.dot(_n)).normalize();
        _elbow.copy(_shoulder).addScaledVector(_n, along).addScaledVector(pole, out);
        const to = _t2.copy(_shoulder).addScaledVector(_n, dist).clone();
        f._aimBone(top, mid, _dir.subVectors(_elbow, _shoulder), rootQ, 1);
        f._aimBone(mid, end, _dir.subVectors(to, this.local(mid, _t1)), rootQ, 1);
        return Math.abs(want - dist);
    }

    /** Bend an arm so that its wrist lands on `wrist`, and point the hand along `hand`. */
    reachArm(side, wrist, pole, hand, rootQ) {
        const B = this.bones;
        const aim = _n2.copy(hand);
        this.reach(B[`${side}arm`], B[`${side}forearm`], B[`${side}hand`], wrist, pole, rootQ);
        this.f._aimBone(B[`${side}hand`], B[`${side}handmiddle1`], aim, rootQ, 1);
    }

    // =====================================================================
    // The weapon
    // =====================================================================
    /** Stand the champion's own blade (or axe) upright in the earth between them and the fire. */
    plantWeapon() {
        const f = this.f;
        const rig = f.swordRig;
        this.planted = null;
        if (!rig || !rig.group) return;
        const grp = rig.group;
        grp.visible = true;

        // How far the weapon reaches past the grip, measured on the weapon itself.
        grp.position.set(0, 0, 0);
        grp.quaternion.identity();
        f.root.updateMatrixWorld(true);
        _m.copy(grp.matrixWorld).invert();
        const reach = new THREE.Box3();
        grp.traverse((o) => {
            if (!o.isMesh || !o.geometry) return;
            if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
            reach.union(_box.copy(o.geometry.boundingBox).applyMatrix4(_m2.multiplyMatrices(_m, o.matrixWorld)));
        });
        const tip = (reach.isEmpty() ? rig.bladeLen || 1 : reach.max.y) * grp.scale.y;

        // Point down, the cross-guard square to the camera, leaning a hand's breadth.
        _y.set(0.06, -1, -0.07).normalize();
        _x.set(1, 0, 0).addScaledVector(_y, -_y.x).normalize();
        _z.crossVectors(_x, _y);
        _q.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
        grp.quaternion.copy(f.root.getWorldQuaternion(_rootQ).invert()).multiply(_q);

        // An axe rests on its head; a sword is driven in for a fifth of its length.
        const sink = rig.isAxe ? 0.03 : 0.2;
        const yaw = f.root.rotation.y;
        const ahead = 0.8 * this.unit;
        _t1.copy(f.root.position);
        _t1.x += Math.sin(yaw) * ahead;
        _t1.z += Math.cos(yaw) * ahead + 0.16;
        const ground = this.heightFn(_t1.x, _t1.z);
        this.earth = v3(_t1.x + 0.06 * tip, ground, _t1.z - 0.05 * tip);          // where it goes in
        _t1.y = ground + tip * (1 - sink);
        grp.position.copy(f.root.worldToLocal(_t1));
        this.planted = {
            tip,
            half: rig.isAxe && !reach.isEmpty() ? Math.max(reach.max.x, reach.max.z) * grp.scale.x : 0,
            grip: grp.position.clone(),
            blade: v3(0, 1, 0).applyQuaternion(grp.quaternion),
            flat: v3(0, 0, 1).applyQuaternion(grp.quaternion),
        };
    }

    // =====================================================================
    // Rising
    // =====================================================================
    /** Remember the kneeling pose as it is at this moment: the rise starts out from it. */
    beginRise() {
        const B = this.bones;
        this.f.root.updateMatrixWorld(true);
        this.from = null;
        if (!B.leftupleg || !B.rightupleg || !this.hasArms() || !this.stand.ankle.left || !this.stand.ankle.right) return;
        const at = (name) => this.local(B[name], v3());
        const from = { ankle: {}, toe: {}, palm: {}, hand: {}, pole: {} };
        for (const side of ['left', 'right']) {
            from.ankle[side] = at(`${side}foot`);
            from.toe[side] = B[`${side}toebase`] ? at(`${side}toebase`).sub(from.ankle[side]).normalize() : v3(0, -0.15, -1);
            const wrist = at(`${side}hand`);
            const knuckle = B[`${side}handmiddle1`] ? at(`${side}handmiddle1`) : wrist.clone().add(v3(0, 0.08, 0.03));
            from.hand[side] = knuckle.clone().sub(wrist).normalize();
            from.palm[side] = wrist.clone().lerp(knuckle, PALM);
            const s = side === 'left' ? 1 : -1;
            from.pole[side] = v3(0.8 * s, -1, -0.1);
        }
        this.handLen = at('righthand').distanceTo(B.righthandmiddle1 ? at('righthandmiddle1') : at('righthand').add(v3(0, 0.09, 0)));
        this.from = from;
    }

    /**
     * The rise, `t` seconds after Amen: head up, a hand to the weapon, one foot forward, up onto the feet
     * drawing the blade out of the earth, and the blade swung up against the sky.
     */
    rise(t, breath = 0) {
        const f = this.f;
        const B = this.bones;
        const { from, stand, planted, unit: u } = this;
        if (!from) return;

        // Body: forward over the front foot, then up.
        const up = ease(0.72, T.up, t);
        const lunge = ease(0.2, 0.8, t);
        const raise = ease(T.up - 0.12, T.cry + 0.02, t);
        const land = Math.exp(-(((t - T.cry - 0.05) / 0.16) ** 2));      // the weight settles as the blade stops
        const drop = lerp(this.drop, 0.045 * u + 0.018 * land, up) - 0.02 * u * Math.sin(Math.PI * up);
        const ahead = lerp(0, lerp(0.07, 0.1, up) * u, lunge);
        const rootQ = this.reset(drop, ahead);

        // Back: leaning into it while the legs push, then straight, then chest out.
        const lean = lerp(1, 0.2, ease(0.1, 0.6, t)) + 1.25 * ease(0.3, 0.8, t) * (1 - ease(1.05, T.up, t)) - 0.42 * raise;
        const look = lerp(1, -0.15, ease(0.0, 0.55, t)) - 0.35 * raise;
        this.bow(lean, breath * (1 - 0.5 * up), rootQ, look);
        // The chest and the face come round toward the camera.
        const round = raise;
        f._yawBone(B.spine1, -0.16 * round, rootQ);
        f._yawBone(B.spine2, -0.14 * round, rootQ);
        f._yawBone(B.head, -0.2 * round, rootQ);

        this.stepFeet(t, u, stand, from, rootQ);

        // Arms. The right hand goes to the weapon and brings it up; the left pushes off the knee, then falls to the side.
        const grip = planted ? planted.grip : v3(-0.2 * u, 0.9 * u, 0.62 * u);
        const tip = planted ? planted.tip : 1.1;
        const toGrip = ease(0.12, T.grip, t);
        const pulled = spring(T.pull - 0.12, T.up, t);
        // High enough to bring the point clear of the ground, close in front of the shoulder.
        const clear = Math.min(1.72 * u, tip + 0.1);
        _palmR.lerpVectors(from.palm.right, grip, toGrip);
        _palmR.y += 0.05 * u * Math.sin(Math.PI * toGrip);
        _palmR.lerp(_t1.set(-0.3 * u, Math.max(clear, 1.3 * u), 0.5 * u), pulled);
        _palmR.lerp(_t1.set(-0.47 * u, 1.71 * u + 0.006 * breath, 0.0), raise);
        _palmR.x -= 0.1 * u * Math.sin(Math.PI * raise);
        _handR.lerpVectors(from.hand.right, _t1.set(0.12, -0.12, 1), toGrip).lerp(_t1.set(0.1, 0.1, 1), pulled).lerp(_t1.set(0.3, 0.5, 0.8), raise).normalize();
        _wrist.copy(_palmR).addScaledVector(_handR, -PALM * this.handLen);
        _pole.copy(from.pole.right).lerp(_t1.set(-1, -0.75, -0.2), toGrip).lerp(_t1.set(-1, -0.35, -0.1), raise);
        this.reachArm('right', _wrist, _pole, _handR, rootQ);

        const toKnee = ease(0.1, 0.6, t);
        const toSide = ease(1.0, T.up + 0.1, t);
        _palmL.lerpVectors(from.palm.left, this.kneePoint(_t2, u), toKnee);
        _palmL.lerp(_t1.set(0.4 * u, 0.93 * u, 0.24 * u), toSide);
        _palmL.x += 0.07 * u * Math.sin(Math.PI * toSide);
        _handL.lerpVectors(from.hand.left, _t1.set(0.05, -0.55, 0.85), toKnee).lerp(_t1.set(-0.1, -0.75, 0.6), toSide).normalize();
        _wrist.copy(_palmL).addScaledVector(_handL, -PALM * this.handLen);
        _pole.copy(from.pole.left).lerp(_t1.set(1, -0.5, -0.35), toKnee).lerp(_t1.set(0.75, 0, -0.85), toSide);
        this.reachArm('left', _wrist, _pole, _handL, rootQ);

        this.closeHands(ease(1.0, T.up, t), ease(0.34, T.grip + 0.06, t));
        this.carryWeapon(t, raise, rootQ);
        if (f.twistJoints && f.twistJoints.size) f.twistJoints.update();
    }

    /** On top of the knee of the leg that steps forward. */
    kneePoint(out, u) {
        this.local(this.bones.leftleg, out);
        out.y += 0.09 * u;
        out.z -= 0.03 * u;
        return out;
    }

    stepFeet(t, u, stand, from, rootQ) {
        const f = this.f;
        const B = this.bones;
        // The left foot is set down ahead; the right one tucks its toes under, pushes, and comes up behind it.
        for (const [side, s] of [['left', 1], ['right', -1]]) {
            const left = side === 'left';
            const home = stand.ankle[side];
            const a = from.ankle[side];
            const step = left ? ease(0.16, 0.74, t) : ease(1.02, T.up + 0.06, t);
            const tuck = left ? 0 : ease(0.2, 0.7, t) * (1 - step);
            const z = left ? 0.36 * u : -0.16 * u;
            _t1.set(lerp(a.x, home.x + 0.035 * s * u, step), lerp(a.y, home.y, step), lerp(a.z, z, step));
            _t1.y += (left ? 0.11 : 0.09) * u * Math.sin(Math.PI * step) + 0.085 * u * tuck;
            const ankle = _t1.clone();
            // The knee points ahead; standing, a little out over the toes.
            this.reach(B[`${side}upleg`], B[`${side}leg`], B[`${side}foot`], ankle, _pole.set(0.16 * s, 0, 1), rootQ);

            // The foot rolls from lying back on its instep, over the toes, to flat on the ground.
            const back = Math.atan2(-from.toe[side].y, from.toe[side].z);
            const roll = left ? ease(0.16, 0.6, t) : Math.max(0.42 * ease(0.2, 0.7, t), step);
            const angle = lerp(back, 0.5, roll);
            f._aimBone(B[`${side}foot`], B[`${side}toebase`], _dir.set(from.toe[side].x * (1 - roll), -Math.sin(angle), Math.cos(angle)), rootQ, 1);
            const flat = left ? ease(0.45, 0.74, t) : ease(1.25, T.up + 0.06, t);
            if (flat > 0) {
                const foot = B[`${side}foot`];
                _q.copy(foot.parent.getWorldQuaternion(_q2)).invert().multiply(_q2.copy(rootQ).multiply(stand.footQ[side]));
                foot.quaternion.slerp(_q, flat);
            }
        }
    }

    /** The weapon: in the earth until the hand has it, then carried point down, then swung up and over. */
    carryWeapon(t, raise, rootQ) {
        const f = this.f;
        const rig = f.swordRig;
        const { planted } = this;
        if (!rig || !rig.group || !planted) return;

        // Straight up out of the ground first; then the point comes forward and up in front of them.
        const swing = ease(T.up - 0.2, T.cry + 0.04, t);
        const over = 0.07 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - T.cry) / 0.5))) * Math.exp(-Math.max(0, t - T.cry) * 3);
        const angle = -Math.PI / 2 + (Math.PI / 2 + 1.64 + over) * swing;
        _blade.set(-0.34 * Math.cos(angle) - 0.06 * swing, Math.sin(angle), Math.cos(angle)).normalize();
        _blade.lerp(planted.blade, 1 - ease(T.pull, T.up, t)).normalize();
        _flat.copy(planted.flat).lerp(_t1.set(Math.sign(planted.flat.x) || 1, 0, 0.25 * swing), ease(T.pull, T.up, t));
        _flat.addScaledVector(_blade, -_flat.dot(_blade)).normalize();
        _x.crossVectors(_blade, _flat).normalize();
        rig.group.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _blade, _flat));

        // Turn the hand about its own length so that its grip lies along the haft.
        const hold = ease(0.3, T.grip, t);
        if (hold > 0) {
            const hand = this.bones.righthand;
            _y.copy(this.haftInHand).applyQuaternion(hand.getWorldQuaternion(_q2)).applyQuaternion(_q.copy(rootQ).invert());
            _z.copy(_blade).multiplyScalar(_blade.y < 0 ? -1 : 1).lerp(_t1.set(0, 1, 0), 0.5 * Math.sin(Math.PI * swing)).normalize();
            _y.addScaledVector(_handR, -_y.dot(_handR));
            _z.addScaledVector(_handR, -_z.dot(_handR));
            if (_y.lengthSq() > 1e-4 && _z.lengthSq() > 1e-4) {
                _y.normalize();
                _z.normalize();
                const roll = Math.atan2(_t1.crossVectors(_y, _z).dot(_handR), _y.dot(_z)) * hold;
                // Half of the turn is the forearm's, as it is in life.
                const fore = this.bones.rightforearm;
                _t2.subVectors(this.local(hand, _t2), this.local(fore, _t1)).normalize();
                f._turnBone(fore, _t2, roll * 0.5, rootQ);
                f._aimBone(hand, this.bones.righthandmiddle1, _handR, rootQ, 1);
                f._turnBone(hand, _handR, roll * 0.5, rootQ);
            }
        }

        // It goes where the palm goes, once it is out of the ground.
        f._getPalmLocalPos(f.rightHandBone || this.bones.righthand, f.rightFingerBone || this.bones.righthandmiddle1, PALM, _t1, _t2, _palmR);
        rig.group.position.copy(planted.grip).lerp(_palmR, ease(T.grip - 0.08, T.pull, t));
    }
}

const _n2 = v3();
