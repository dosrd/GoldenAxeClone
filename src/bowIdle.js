import * as THREE from 'three';
import { MixamoAnimRetargeter } from './animRetarget.js';

/**
 * The archer hero's standing pose with her bow in hand: "low ready".
 *
 * There is no mocap clip for it. The stance is the first frame of the draw-arrow clip (feet wide, side-on
 * to the enemy, chest to the camera); from there the arms are placed by reach: the bow hand low in front
 * of the leading hip, the string hand at the belt with the arrow already on the string, the head turned
 * to the enemy. A slow breath, with the feet held where they stand, makes it a loop.
 *
 * The bow, string and arrow are not part of the clip: Fighter3D.updateBowAlignment lays them between the
 * two hands every frame, so where the hands go here is where the arrow points.
 */
export const BOW_IDLE = 'BowIdle';

// Lengths are metres on a hero whose hip joint stands HIP_HEIGHT above the ground in this stance, and are
// scaled to the model's own hip height. Axes are the fighter's: x across the lane (negative is the side
// her chest is turned to, the camera's side when she faces right), y up, z toward the enemy.
const HIP_HEIGHT = 1.123;
const DEFAULTS = {
    duration: 3.8,                      // one breath, seconds
    keys: 12,
    bowHand: [-0.20, 0.95, 0.52],       // left wrist
    bowElbow: [0.55, 0.25, -0.45],      // which way that elbow points
    drawHand: [-0.29, 1.29, 0.06],      // right wrist
    drawElbow: [-0.35, -0.25, -1.0],
    face: [-0.30, -0.04, 1.0],          // where she looks
    neckShare: 0.4,                     // how much of the head turn the neck takes
    chestLift: 7,                       // degrees the upper spine is straightened: she stands taller than in the clip
    shoulderDip: 7,                     // degrees the shoulders tilt toward the bow hand
    hipsDrop: 0.03,                     // sinks into the stance
    widen: 0.05,                        // each foot this much further out along the stance
    breath: 1.0,                        // degrees of chest rise
    bob: 0.004,                         // hips rise and fall
    sway: 0.008,                        // weight drifts along the stance
    handDrift: 0.006,                   // the hands ride the breath
};

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _r0 = new THREE.Vector3();
const _r1 = new THREE.Vector3();
const _r2 = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _perp = new THREE.Vector3();
const _joint = new THREE.Vector3();
const _goal = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _qd = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Builds the clip for `model` (already parented to its fighter's root, and not yet animated).
 * `clips` is the model's retargeted clip set; the result uses the same track names, so it plays and
 * cross-fades with them. Returns null if the skeleton lacks a bone the pose needs.
 */
export function buildBowIdleClip(model, clips, options = {}) {
    const P = { ...DEFAULTS, ...options };
    const space = model.parent;
    const stance = clips.get('BowDraw');
    if (!space || !stance) return null;

    const byName = new Map();
    const bone = {};
    model.traverse((o) => {
        if (!o.isBone) return;
        byName.set(o.name, o);
        bone[MixamoAnimRetargeter.normalizeBoneName(o.name)] = o;
    });
    for (const n of ['hips', 'spine', 'spine1', 'spine2', 'neck', 'head', 'leftarm', 'leftforearm', 'lefthand',
        'rightarm', 'rightforearm', 'righthand', 'leftupleg', 'leftleg', 'leftfoot', 'rightupleg', 'rightleg', 'rightfoot']) {
        if (!bone[n]) return null;
    }

    // --- working in the fighter's own axes -------------------------------------------------------------
    const spaceQi = new THREE.Quaternion();
    space.updateMatrixWorld(true);
    space.getWorldQuaternion(spaceQi).invert();
    const posOf = (b, out) => space.worldToLocal(b.getWorldPosition(out));
    const quatOf = (b, out) => b.getWorldQuaternion(out).premultiply(spaceQi);
    const setQuat = (b, q) => {
        quatOf(b.parent, _qp).invert();
        b.quaternion.copy(_qp).multiply(q);
        b.updateMatrixWorld(true);
    };
    const turn = (b, delta) => setQuat(b, quatOf(b, _q).premultiply(delta));
    const turnAbout = (b, axis, degrees) => turn(b, _qd.setFromAxisAngle(axis, THREE.MathUtils.degToRad(degrees)));
    // Swing a bone so that its child lies toward `target`.
    const aim = (b, child, target) => {
        posOf(b, _a);
        posOf(child, _b).sub(_a).normalize();
        _c.copy(target).sub(_a).normalize();
        turn(b, _qd.setFromUnitVectors(_b, _c));
    };
    // Two-bone reach: put `end` on `target`, the middle joint bending toward `pole`.
    const reach = (upper, lower, end, target, pole) => {
        posOf(upper, _r0); posOf(lower, _r1); posOf(end, _r2);
        const la = _r1.distanceTo(_r0);
        const lb = _r2.distanceTo(_r1);
        _dir.copy(target).sub(_r0);
        const d = THREE.MathUtils.clamp(_dir.length(), Math.abs(la - lb) + 1e-3, (la + lb) * 0.999);
        _dir.normalize();
        const along = (la * la - lb * lb + d * d) / (2 * d);
        const out = Math.sqrt(Math.max(0, la * la - along * along));
        _perp.copy(pole).addScaledVector(_dir, -pole.dot(_dir));
        if (_perp.lengthSq() < 1e-8) _perp.set(0, 1, 0).addScaledVector(_dir, -_dir.y);
        _perp.normalize();
        _joint.copy(_r0).addScaledVector(_dir, along).addScaledVector(_perp, out);
        aim(upper, lower, _joint);
        _goal.copy(_r0).addScaledVector(_dir, d);
        aim(lower, end, _goal);
    };

    // --- the stance: the draw clip's first frame ---------------------------------------------------------
    const before = [];
    for (const b of byName.values()) before.push([b, b.quaternion.clone(), b.position.clone()]);

    const tracked = [];      // [bone, base quaternion]
    let hipsTrack = null;
    for (const track of stance.tracks) {
        const dot = track.name.lastIndexOf('.');
        const b = byName.get(track.name.slice(0, dot));
        if (!b) continue;
        const v = track.values;
        if (track.name.endsWith('.quaternion')) {
            // The string hand's fingers come from the end of the clip, where they are hooked on the string.
            const n = MixamoAnimRetargeter.normalizeBoneName(b.name);
            const i = n.startsWith('righthand') && n !== 'righthand' ? v.length - 4 : 0;
            tracked.push([b, new THREE.Quaternion(v[i], v[i + 1], v[i + 2], v[i + 3])]);
        } else if (track.name.endsWith('.position') && b === bone.hips) {
            hipsTrack = new THREE.Vector3(v[0], v[1], v[2]);
        }
    }
    const hipsBase = hipsTrack || bone.hips.position.clone();
    const applyStance = () => {
        for (const [b, q] of tracked) b.quaternion.copy(q);
        bone.hips.position.copy(hipsBase);
        model.updateMatrixWorld(true);
    };
    applyStance();

    // Landmarks of the stance.
    const hipsAt = posOf(bone.hips, new THREE.Vector3());
    const scale = hipsAt.y / HIP_HEIGHT;
    const ground = new THREE.Vector3(hipsAt.x, 0, hipsAt.z);
    const at = (p) => new THREE.Vector3(p[0], p[1], p[2]).multiplyScalar(scale).add(ground);
    const across = posOf(bone.leftarm, new THREE.Vector3()).sub(posOf(bone.rightarm, _a)).setY(0).normalize();  // along the shoulders, toward the bow hand
    const front = new THREE.Vector3().crossVectors(across, UP).normalize();                                      // the way the chest faces
    const legs = ['left', 'right'].map((side) => {
        const up = bone[side + 'upleg'];
        const low = bone[side + 'leg'];
        const foot = bone[side + 'foot'];
        const hip = posOf(up, new THREE.Vector3());
        const knee = posOf(low, new THREE.Vector3());
        const ankle = posOf(foot, new THREE.Vector3());
        const pole = knee.clone().sub(hip.clone().add(ankle).multiplyScalar(0.5)).normalize();
        ankle.addScaledVector(across, (side === 'left' ? 1 : -1) * P.widen * scale);
        return { up, low, foot, ankle, pole, footQ: quatOf(foot, new THREE.Quaternion()) };
    });
    // How far the hips sit from the bone's own origin, per metre in the fighter's axes (the armature is scaled).
    const hipsParentInv = new THREE.Matrix4().copy(bone.hips.parent.matrixWorld).invert();
    const moveHips = (offset) => {
        _a.copy(hipsAt).add(offset);
        space.localToWorld(_a).applyMatrix4(hipsParentInv);
        bone.hips.position.copy(_a);
        bone.hips.updateMatrixWorld(true);
    };

    const bowElbow = new THREE.Vector3().fromArray(P.bowElbow).normalize();
    const drawElbow = new THREE.Vector3().fromArray(P.drawElbow).normalize();
    const faceDir = new THREE.Vector3().fromArray(P.face).normalize();
    const eyes = bone.leye && bone.reye && bone.headtopend;
    // A generated rig has no eye bones; it marks the face with one bone out in front of it instead.
    const nose = !eyes && bone.headfront && bone.headtopend;
    // Turn `b` by `share` of what it takes for the face to look along faceDir, head upright.
    const lookWith = (b, share) => {
        if (!eyes && !nose) return;
        posOf(bone.headtopend, _b).sub(posOf(bone.head, _c)).normalize();           // up the skull
        if (eyes) {
            posOf(bone.leye, _a).sub(posOf(bone.reye, _c)).normalize();             // across the face
        } else {
            posOf(bone.headfront, _a).sub(posOf(bone.head, _c));                    // out of the face
            _a.crossVectors(_b, _a).normalize();                                    // across it
        }
        const fwd = _c.crossVectors(_a, _b).normalize();
        _b.crossVectors(fwd, _a).normalize();
        _m.makeBasis(_a.clone(), _b.clone(), fwd.clone());
        const wantX = new THREE.Vector3().crossVectors(UP, faceDir).normalize();
        const wantY = new THREE.Vector3().crossVectors(faceDir, wantX).normalize();
        _m2.makeBasis(wantX, wantY, faceDir);
        _m2.multiply(_m.transpose());
        _qd.setFromRotationMatrix(_m2);
        turn(b, _q.identity().slerp(_qd, share).clone());
    };

    // --- one pose per key --------------------------------------------------------------------------------
    const n = Math.max(4, Math.round(P.keys));
    const frames = [];
    const offset = new THREE.Vector3();
    for (let k = 0; k < n; k++) {
        const ph = (k / n) * Math.PI * 2;
        const breath = Math.sin(ph);                 // +1 with the lungs full
        const drift = Math.sin(ph + 0.9);
        applyStance();

        // Weight: the hips sink into the stance, rise a little with the breath and drift along it.
        offset.set(0, -P.hipsDrop * scale + P.bob * scale * breath, 0).addScaledVector(across, P.sway * scale * drift);
        moveHips(offset);

        // Spine: taller than the clip, shoulders tipped to the bow hand, chest rising with the breath.
        const lift = -(P.chestLift + P.breath * breath);
        turnAbout(bone.spine, across, lift * 0.2);
        turnAbout(bone.spine1, across, lift * 0.4);
        turnAbout(bone.spine2, across, lift * 0.4);
        turnAbout(bone.spine1, front, P.shoulderDip * 0.5);
        turnAbout(bone.spine2, front, P.shoulderDip * 0.5);

        // Feet stay where they stand, flat as they were.
        for (const leg of legs) {
            reach(leg.up, leg.low, leg.foot, leg.ankle, leg.pole);
            setQuat(leg.foot, leg.footQ);
        }

        // Hands.
        const ride = P.handDrift * scale;
        _goal.copy(at(P.bowHand)).addScaledVector(UP, ride * 0.6 * breath).addScaledVector(across, ride * 0.5 * drift);
        reach(bone.leftarm, bone.leftforearm, bone.lefthand, _goal.clone(), bowElbow);
        _goal.copy(at(P.drawHand)).addScaledVector(UP, ride * breath).addScaledVector(across, ride * 0.3 * drift);
        reach(bone.rightarm, bone.rightforearm, bone.righthand, _goal.clone(), drawElbow);

        // Eyes on the enemy.
        lookWith(bone.neck, P.neckShare);
        lookWith(bone.head, 1);

        frames.push({ hips: bone.hips.position.clone(), quats: tracked.map(([b]) => b.quaternion.clone()) });
    }
    frames.push(frames[0]);

    // Leave the skeleton as it was found.
    for (const [b, q, p] of before) { b.quaternion.copy(q); b.position.copy(p); }
    model.updateMatrixWorld(true);

    // --- tracks ------------------------------------------------------------------------------------------
    const times = frames.map((_, k) => (k / n) * P.duration);
    const tracks = [];
    tracked.forEach(([b], i) => {
        const still = frames.every((f) => Math.abs(f.quats[i].dot(frames[0].quats[i])) > 0.9999999);
        const use = still ? [frames[0]] : frames;
        const values = new Float32Array(use.length * 4);
        let prev = null;
        use.forEach((f, k) => {
            const q = f.quats[i].clone();
            if (prev && prev.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
            q.toArray(values, k * 4);
            prev = q;
        });
        tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, still ? [0] : times, values));
    });
    const hipValues = new Float32Array(frames.length * 3);
    frames.forEach((f, k) => f.hips.toArray(hipValues, k * 3));
    tracks.push(new THREE.VectorKeyframeTrack(`${bone.hips.name}.position`, times, hipValues));
    return new THREE.AnimationClip(BOW_IDLE, P.duration, tracks);
}
