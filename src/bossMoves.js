import * as THREE from 'three';
import { ROAD_MIN_Z, ROAD_MAX_Z } from './world.js';
import { ENEMY_ARCHETYPES } from './stages.js';
import { firePalette, makeFlame } from './fireFx.js';
import { spinPath, hurlPath, turningPath } from './lash.js';
import { LEAP_BLOW } from './fighter.js';
import { VirtualLight } from './render/lights.js';

/**
 * What a chapter boss does besides swinging: blows of his own, made for the weapon he carries, and
 * calling his men in.
 *
 * The director (ai.js) offers him a turn with tryMove(). A move is an object for Fighter3D.enemySpecial():
 * how long it takes, when the blow falls, how he is posed. What it does to the field is stepped here by the
 * seconds he has been in it, so a blow that staggers him takes the warning off the ground and nothing comes.
 * Every blow is marked on the ground first, where it will land and for as long as there is to get out of it.
 *
 * Which boss has which moves, and who comes when he calls, is in stages.js (`moves`, `summons`).
 *
 * World angles are about the upright axis, 0 along +X and growing toward the camera. In a man's own space
 * +Z is ahead of him and +X his left.
 */

const TAU = Math.PI * 2;
const FRONT = 0.39;                // he stands turned a little to the camera: his enemy is this far off straight ahead
// How many men may stand with him at once, and how often he calls of his own accord. He calls twice besides, after each of his rages.
const MEN = { story: 2, warrior: 3, champion: 4 };
const SPARE_CALLS = { story: 1, warrior: 2, champion: 3 };
const PAUSE = [9, 12.5];       // seconds between two of his own blows, on Normal
const HELD_UP = new Set(['HIT', 'KNOCKDOWN', 'GET_UP', 'RISE', 'LEAP']);       // what a man finishes before he runs

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const wrap = (a) => a - TAU * Math.round(a / TAU);
const within = ([a, b]) => a + Math.random() * (b - a);
/** The place `r` metres from `from` at world angle `a`. */
const spot = (from, a, r, y = 0) => new THREE.Vector3(from.x + Math.cos(a) * r, y, from.z + Math.sin(a) * r);
/** World angle `a` as a heading in his own space, from straight ahead toward his left. */
const heading = (f, a) => wrap(Math.PI / 2 - f.currentYaw - a);
/** He is this big: 1 is a man whose hips are a metre off the ground. */
const sizeOf = (f) => f.gearScale * 1.24;

/** Runs each beat, `[seconds, what happens]`, once, when the move has got that far. */
function timeline(beats) {
    let i = 0;
    return (t, live) => { while (i < beats.length && t >= beats[i][0]) beats[i++][1](live); };
}

/** Turns the whole man about `turns` times toward his left, from `from` seconds into the move for `dur`. */
function turnRound(from, dur, turns) {
    let yaw0 = null;
    let done = false;
    return (f) => {
        const u = (f.kickAge - from) / dur;
        if (u <= 0) return null;
        if (yaw0 === null) yaw0 = f.currentYaw;
        if (u >= 1) {
            if (!done) f.currentYaw = yaw0;
            done = true;
            return null;
        }
        // Quick to get going, and it runs down at the end.
        return yaw0 + turns * TAU * (u < 0.5 ? lerp(ease(u), u, 0.6) : 1 - Math.pow(1 - u, 1.25) * (0.5 / Math.pow(0.5, 1.25)));
    };
}

// =============================================================================
// How he holds his weapon when no clip does it for him
// =============================================================================

const ARMS = ['rightarm', 'rightforearm', 'leftarm', 'leftforearm'];
const _was = ARMS.map(() => new THREE.Quaternion());
const _right = new THREE.Vector3();
const _left = new THREE.Vector3();
const _want = new THREE.Vector3();
const _palm = new THREE.Vector3();
const _finger = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _hand = new THREE.Vector3();
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();

/** Bring the palm of one hand to `at` (world), the elbow hanging down and out. */
function reach(f, b, side, at, rootQ) {
    const hand = f[`${side}HandBone`];
    const finger = f[`${side}FingerBone`];
    _pole.set(side === 'left' ? 0.55 : -0.55, -0.8, -0.25).applyQuaternion(rootQ);
    _want.copy(at);
    for (let i = 0; i < 3; i++) {
        // The arm is bent so that the wrist gets there; then by how far the palm is off it.
        f._reachLeg(b[`${side}arm`], b[`${side}forearm`], b[`${side}hand`], _want, _pole);
        if (i === 2) break;
        hand.getWorldPosition(_palm);
        if (finger) _palm.lerp(finger.getWorldPosition(_finger), 0.52);
        _want.add(_palm.sub(at).negate());
    }
}

/**
 * Both hands on the haft: the weapon points along `dir`, the leading hand at `hand` (both in his own space,
 * `hand` in lengths of his hip height), the other further down the haft. Taken over from the clip by `k`.
 */
function holdOut(f, b, rootQ, dir, hand, k = 1, spread = 0.3) {
    if (k <= 0) return;
    const size = sizeOf(f);
    ARMS.forEach((n, i) => _was[i].copy(b[n].quaternion));
    dir.normalize();
    _right.copy(hand).multiplyScalar(size);
    _left.copy(_right).addScaledVector(dir, -spread * size);
    f.root.localToWorld(_right);
    f.root.localToWorld(_left);
    reach(f, b, 'right', _right, rootQ);
    reach(f, b, 'left', _left, rootQ);
    if (k < 1) ARMS.forEach((n, i) => b[n].quaternion.copy(_was[i].slerp(b[n].quaternion, k)));
    f.bladeAim.copy(dir);
    f.bladeFlat.set(0, 0, 0);
    f.bladeAimBlend = k;
}

/** Bend him at the waist: forward when `lean` is positive, round to his left when `turn` is; his eyes stay where they were. */
function bend(f, b, rootQ, lean, turn) {
    f._pitchBone(b.spine, lean * 0.5, rootQ);
    f._pitchBone(b.spine1, lean * 0.5, rootQ);
    f._yawBone(b.spine, turn * 0.4, rootQ);
    f._yawBone(b.spine1, turn * 0.35, rootQ);
    f._yawBone(b.spine2, turn * 0.25, rootQ);
    f._yawBone(b.head, -turn * 0.7, rootQ);
}

// =============================================================================
// The horn he calls with
// =============================================================================

let hornParts = null;
/** A ram's horn bound in gold, for a man of size 1. It leaves the lips along +Z, dips and sweeps up to the bell. */
function buildHorn() {
    if (!hornParts) {
        const line = new THREE.CatmullRomCurve3([[0, 0], [-0.03, 0.1], [-0.072, 0.23], [-0.06, 0.37], [0.03, 0.5], [0.16, 0.57]].map(([y, z]) => new THREE.Vector3(0, y, z)));
        const rings = 40;
        const sides = 16;
        const pos = [];
        const col = [];
        const idx = [];
        const dark = new THREE.Color(0x2a1a10);
        const pale = new THREE.Color(0xe0cda2);
        const c = new THREE.Color();
        const thick = (t) => 0.011 + 0.062 * Math.pow(t, 1.35) + 0.018 * Math.max(0, (t - 0.86) / 0.14) ** 2;
        const at = new THREE.Vector3();
        const tan = new THREE.Vector3();
        const up = new THREE.Vector3();
        const side = new THREE.Vector3(1, 0, 0);
        // Out along the horn, over the lip of the bell and back down inside it.
        for (let i = 0; i <= rings + 8; i++) {
            const inside = i > rings;
            const t = inside ? 1 - (i - rings) * 0.035 : i / rings;
            line.getPointAt(t, at);
            line.getTangentAt(t, tan);
            up.crossVectors(tan, side).normalize();
            const r = thick(t) * (inside ? 0.86 : 1) * (1 + (inside ? 0 : 0.035 * Math.sin(t * 60) * (1 - t)));
            c.copy(dark).lerp(pale, ease((t - 0.12) / 0.6)).multiplyScalar(inside ? 0.28 : 1);
            for (let j = 0; j <= sides; j++) {
                const a = (j / sides) * TAU;
                pos.push(at.x + (side.x * Math.cos(a) + up.x * Math.sin(a)) * r, at.y + (side.y * Math.cos(a) + up.y * Math.sin(a)) * r, at.z + (side.z * Math.cos(a) + up.z * Math.sin(a)) * r);
                col.push(c.r, c.g, c.b);
                if (i < rings + 8 && j < sides) {
                    const p = i * (sides + 1) + j;
                    idx.push(p, p + 1, p + sides + 1, p + 1, p + sides + 2, p + sides + 1);
                }
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const bands = [[0.0, 0.011], [0.2, 0.008], [0.52, 0.009], [0.985, 0.011]].map(([t, w]) => {
            const g = new THREE.TorusGeometry(thick(t) * 1.04, w, 8, 26);
            g.applyQuaternion(_q.setFromUnitVectors(_v.set(0, 0, 1), line.getTangentAt(t)));
            return g.translate(...line.getPointAt(t).toArray());
        });
        hornParts = {
            geo, bands,
            horn: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0, side: THREE.DoubleSide }),
            gold: new THREE.MeshStandardMaterial({ color: 0xe8b040, roughness: 0.26, metalness: 0.95 }),
            grip: line.getPointAt(0.4),
            bell: line.getPointAt(1),
        };
    }
    const { geo, bands, horn, gold, grip, bell } = hornParts;
    const g = new THREE.Group();
    g.add(new THREE.Mesh(geo, horn), ...bands.map((b) => new THREE.Mesh(b, gold)));
    g.traverse((o) => { o.castShadow = true; });
    g.userData = { grip, bell };
    g.visible = false;
    return g;
}

// =============================================================================
// Calling his men
// =============================================================================

const CALLS = {
    /** A horn at his lips, his weapon stood upright beside him. */
    horn(bm, e, summon) {
        const dur = 1.55;
        const horn = bm.hornFor(e);
        const size = sizeOf(e);
        const atHip = new THREE.Quaternion().setFromAxisAngle(_v.set(1, 0, 0), 1.35);
        const down = (t) => ease(t / 0.32) * (1 - ease((t - dur + 0.32) / 0.32));
        return {
            dur,
            pose(b, rootQ, f) {
                const t = f.kickAge;
                const k = down(t);
                const blow = ease((t - 0.44) / 0.14) * (1 - ease((t - 1.12) / 0.16));
                const h = f.facingRight ? FRONT : -FRONT;
                bend(f, b, rootQ, (-0.42 - 0.12 * blow) * k, 0);
                f._pitchBone(b.head, -0.16 * blow * k, rootQ);
                f._aimBone(b.rightarm, b.rightforearm, _v.set(-0.55, -0.82, 0.06).normalize(), rootQ, k);
                f._aimBone(b.rightforearm, b.righthand, _v.set(-0.3, -0.06, 0.95).normalize(), rootQ, k);
                f.bladeAim.set(-0.12, 1, 0.07).normalize();
                f.bladeFlat.set(-Math.cos(h), 0, Math.sin(h));          // the edge toward his enemy
                f.bladeAimBlend = k;

                // From his belt to his lips. The hand goes with the horn, not the horn with the hand.
                f.mouth.updateWorldMatrix(true, false);
                _m.copy(f.root.matrixWorld).invert().multiply(f.mouth.matrixWorld);
                _m.decompose(_palm, _q, _finger);
                const { grip } = horn.userData;
                _want.copy(grip).applyQuaternion(_q).multiplyScalar(size).add(_palm);
                _hand.set(0.27, 0.98, 0.2).multiplyScalar(size).lerp(_want, k);
                _hand.z += Math.sin(Math.PI * k) * 0.1 * size;
                horn.quaternion.copy(atHip).slerp(_q, k);
                horn.position.copy(_hand).sub(_v.copy(grip).applyQuaternion(horn.quaternion).multiplyScalar(size));
                horn.scale.setScalar(size * (0.4 + 0.6 * ease(t / 0.12)));
                horn.visible = t < dur - 0.06;
                const arm = ease(t / 0.14) * (1 - ease((t - dur + 0.14) / 0.14));
                _was[0].copy(b.leftarm.quaternion);
                _was[1].copy(b.leftforearm.quaternion);
                reach(f, b, 'left', f.root.localToWorld(_hand.clone()), rootQ);
                if (arm < 1) {
                    b.leftarm.quaternion.copy(_was[0].slerp(b.leftarm.quaternion, arm));
                    b.leftforearm.quaternion.copy(_was[1].slerp(b.leftforearm.quaternion, arm));
                }
            },
            step: timeline([
                [0.5, () => bm.at(e).playWarHorn()],
                [0.6, summon],
                ...[0.6, 0.82, 1.04].map((t) => [t, () => bm.game.vfx.spawnShockwave(e.pos, 3.6, e.toneHex, 0.62)]),
            ]),
            end() { horn.visible = false; },
        };
    },

    /** The whip goes round over his head and cracks. */
    whip(bm, e, summon) {
        const hand = e.stance;
        return {
            dur: 1.4,
            pose: (b, rootQ, f) => hand.pose(b, rootQ, f),
            step: timeline([
                [0, () => hand.whirl(e, 1.05, 2.1)],
                [0.5, () => bm.at(e).playWhip()],
                [0.6, summon],
                [0.6, () => bm.game.vfx.spawnShockwave(e.pos, 3.6, e.toneHex, 0.6)],
                [0.95, () => bm.at(e).playWhip()],
            ]),
        };
    },

    /** He drives his blade into the ground, and what is buried there answers. */
    grave(bm, e, summon) {
        return {
            // The end of the casting clip: the blade goes up, comes down into the earth, and he kneels on it.
            dur: 1.6, clip: 'Magic', loop: false, clipFrom: 1.76,
            step: timeline([
                [0.66, summon],
                [0.66, () => {
                    const g = bm.game;
                    const at = spot(e.pos, e.facingRight ? 0 : Math.PI, 1.4);
                    g.vfx.spawnFireImpact(at, bm.paletteOf(e), e.toneHex, 0.7);
                    g.vfx.spawnShockwave(at, 7, e.toneHex, 0.9);
                    g.graveFx.spawnDirtBurst(at.x, at.z, 1.1);
                    bm.at(e).playMeteorImpact();
                    g.addCameraShake(0.35, 0.2);
                }],
            ]),
        };
    },
};

// =============================================================================
// Their own blows
// =============================================================================

/**
 * The weapon comes down and what is in it runs off along the ground.
 * @param {number[]} lines how far each line of fire is turned from the man it is meant for
 */
function groundBreaker(bm, e, { lines, length, half, dmg }) {
    const g = bm.game;
    const tell = 0.92 / e.attackTempo;
    const { a } = bm.aim(e, 0.42);
    const hex = e.bossMagic ? e.bossMagic.colorHex : e.toneHex;
    const palette = bm.paletteOf(e);
    // Cold fire shone on pale ground runs to white. It has to be deeper in colour than his magic, and burn lower.
    const { h } = new THREE.Color(hex).getHSL({});
    const cold = h > 0.2 && h < 0.7;
    const burning = cold ? firePalette(new THREE.Color().setHSL(h - 0.02, 1, 0.455).getHex(), new THREE.Color().setHSL(h - 0.02, 1, 0.745).getHex()) : palette;
    const bright = cold ? 0.72 : 1;
    return {
        dur: tell + 0.8, tell, armored: true, clip: 'JumpAttack', loop: false, clipSpeed: LEAP_BLOW / tell,
        tells: lines.map((d) => bm.line(e, a + d, 1.5, length, half * 2, tell + 0.06, hex)),
        step: timeline([[tell, () => {
            const at = spot(e.pos, a, 1.5, e.floorY);
            e.superArmor = false;
            g.vfx.spawnFireImpact(at, palette, hex, 0.75);
            g.graveFx.spawnScar(at.x, at.z, 1.1, 6);
            bm.at(e).playMeteorImpact();
            g.addCameraShake(0.32, 0.28);
            for (const d of lines) bm.groundFire(e, spot(e.pos, a + d, 1.5, e.floorY), a + d, { length, half, dmg, hex, palette: burning, bright });
        }]]),
    };
}

/**
 * cooldown   seconds before he does it again, from and to
 * when       whether the hero stands where it can reach him
 * near       closer than this there is no room for it, and he springs back first
 * low        it runs along the ground and can be jumped
 * begin      makes the move: what Fighter3D.enemySpecial takes, with `tells` and `step` besides
 */
const MOVES = {
    /** Kashar lays the lash out along the ground, further than any sword reaches. */
    lash: {
        cooldown: [4.6, 6.6],
        near: 1.7,
        when: (s) => s.adx < 6.6 && s.adz < 2.4,
        begin(bm, e) {
            const g = bm.game;
            const tell = 0.74 / e.attackTempo;
            const { a } = bm.aim(e, 0.5);
            const far = 6.2;
            const tip = spot(e.pos, a, far - 0.1, e.floorY + 0.3);
            const hand = e.stance;
            hand.hold = 'overBack';
            hand.drawBack(e, 'over', tell);
            return {
                dur: tell + 0.85, tell, armored: true,
                tells: [bm.line(e, a, 0.8, far, 1.15, tell + 0.1)],
                pose: (b, rootQ, f) => hand.pose(b, rootQ, f),
                step: timeline([
                    [tell, () => {
                        hand.strike(e, 'over', 0.1, { reach: far, aim: tip, hold: 0.22 });
                        bm.at(e).playWhip();
                    }],
                    [tell + 0.1, (live) => {
                        e.superArmor = false;
                        const palette = bm.paletteOf(e);
                        for (let i = 0; i < 9; i++) {
                            const at = spot(e.pos, a, 1.3 + i * 0.6, e.floorY + 0.03);
                            g.vfx.burnFlame(at, palette, { width: 0.4 + Math.random() * 0.25, height: 0.5 + Math.random() * 0.5, life: 0.5 + Math.random() * 0.4, intensity: 1.9, speed: 1.8, flare: 0.1, delay: i * 0.012 });
                        }
                        g.vfx.burst(tip, { color: 0xffc060, count: 14, speed: 4.5, up: 5, gravity: 12, size: 0.05, life: 0.5 });
                        g.vfx.spawnShockwave(tip, 1.3, 0xff6a20, 0.3);
                        g.addCameraShake(0.16, 0.12);
                        if (live) bm.hitAlong(e, a, 0.4, far + 0.35, 0.78, { dmg: 1.25 });
                    }],
                ]),
            };
        },
    },

    /** Kashar turns on his heel with the lash out at the height of a man's shins. */
    sweep: {
        cooldown: [8, 11],
        low: true,
        when: (s) => s.dist < 3.2,
        begin(bm, e) {
            const tell = 0.82 / e.attackTempo;
            const spin = 0.55;
            const far = 4.2;
            const lag = 0.8;
            const hand = e.stance;
            const arm = () => Math.PI / 2 - e.currentYaw + 1.37;         // where his outstretched arm points
            bm.aim(e, 0);
            hand.hold = 'lowBack';
            hand.drawBack(e, 'fore', tell);
            let was = null;
            const beats = timeline([
                [tell, () => {
                    hand.hold = 'lowOut';
                    e.swordRig.lash.rope.follow(turningPath(e.pos, arm, { reach: far, height: e.gearScale, tipHeight: 0.2, lag, dur: spin, fade: 0.4, way: -1, floorY: e.floorY, ease: 0.12 }));
                    bm.at(e).playWhip();
                }],
                [tell + spin, () => { e.superArmor = false; hand.hold = null; }],
            ]);
            return {
                dur: tell + spin + 0.6, tell, armored: true,
                tells: [bm.ring(e.pos, far, tell + spin * 0.5)],
                turn: turnRound(tell, spin, 1),
                pose: (b, rootQ, f) => hand.pose(b, rootQ, f),
                step(t, live) {
                    beats(t, live);
                    if (t < tell || t > tell + spin) return;
                    const p = bm.game.player;
                    const r = Math.hypot(p.pos.x - e.pos.x, p.pos.z - e.pos.z);
                    const now = arm() + lag * Math.pow(Math.min(1, r / far), 1.2);
                    if (live && was !== null && r < far + 0.2 && p.airY < 0.45 && bm.passed(e, was, now, -1)) bm.hit(e, { dmg: 1.1, unblockable: true });
                    was = now;
                },
            };
        },
    },

    /** Korvath swings the ball round over his head and lets it go at a man. */
    hurl: {
        cooldown: [4.8, 7],
        near: 2.1,
        when: (s) => s.adx < 5.4 && s.adz < 2.6,
        begin(bm, e) {
            const g = bm.game;
            const tell = 0.98 / e.attackTempo;
            const fall = 0.2;
            const { a, dist } = bm.aim(e, 0.75);
            const far = clamp(dist, 2.3, 5.0);
            const to = spot(e.pos, a, far, e.floorY + 0.2);
            const { rope } = e.swordRig.lash;
            const round = e.facingRight ? -1 : 1;
            rope.follow(spinPath({ turns: 2.3, reach: 1.15 * e.gearScale, lift: 0.1, lag: 0.3, dur: tell, hold: 0.04, fade: 0.2, way: round, ease: 0.3 }));
            return {
                dur: tell + 1.3, tell, armored: true,
                tells: [bm.ring(to, 1.4, tell + fall)],
                pose(b, rootQ, f) {
                    const t = f.kickAge;
                    const k = ease(t / 0.2) * (1 - ease((t - tell - 0.9) / 0.35));
                    const s = ease((t - tell + 0.05) / 0.2);            // 0 the haft up over his head, 1 flung out at the mark
                    const h = heading(f, a);
                    const c = round * t * 2.3 * TAU;
                    bend(f, b, rootQ, lerp(-0.45, 0.05, s) * k, lerp(-0.12, 0.2, s) * k);
                    _dir.set(0.16 * Math.sin(c), 1, 0.16 * Math.cos(c) - 0.05).lerp(_v.set(Math.sin(h), -0.1, Math.cos(h)), s);
                    _hand.set(-0.07, 1.74, 0.12).lerp(_v.set(0.36 * Math.sin(h) - 0.04, 1.2, 0.4 * Math.cos(h)), s);
                    holdOut(f, b, rootQ, _dir, _hand, k);
                },
                step: timeline([
                    [0.1, () => bm.at(e).playAxeThrow()],
                    [tell * 0.55, () => bm.at(e).playAxeThrow()],
                    [tell, () => {
                        rope.follow(hurlPath(to, { dur: fall, hold: 0.42, fade: 0.5, reach: far + 0.4, rise: 1.2 }));
                        bm.at(e).playSlash(true);
                    }],
                    [tell + fall, (live) => {
                        e.superArmor = false;
                        g.graveFx.spawnDirtBurst(to.x, to.z, 1.5);
                        g.graveFx.spawnScar(to.x, to.z, 1.35, 8);
                        g.vfx.spawnShockwave(to, 1.9, 0xffc070, 0.4);
                        g.vfx.glowPuff(_v.set(to.x, 0.5, to.z), { color: 0x9a8468, size: 2.1, grow: 1.1, life: 0.7, rise: 0.9, opacity: 0.4, additive: false });
                        bm.at(e, to.x).playMeteorImpact();
                        g.addCameraShake(0.35, 0.34);
                        if (live) bm.hitRound(e, to, 1.5, 0.6, { dmg: 1.45, unblockable: true });
                    }],
                ]),
            };
        },
    },

    /** Korvath goes round and round with the ball at the end of its chain, after whoever is near him. */
    whirl: {
        cooldown: [8.5, 12],
        when: (s) => s.dist < 3.9,
        begin(bm, e) {
            const g = bm.game;
            const tell = 0.7 / e.attackTempo;
            const spin = 1.7;
            const turns = 3;
            const far = 2.2 * e.gearScale;
            const lag = 0.35;
            const haft = () => Math.PI / 2 - e.currentYaw;              // he holds it straight out ahead of him
            bm.aim(e, 0);
            let was = null;
            const beats = timeline([
                [tell, () => e.swordRig.lash.rope.follow(turningPath(e.pos, haft, {
                    reach: far, inner: 0.95 * e.gearScale, height: 1.5 * e.gearScale, tipHeight: 1.02 * e.gearScale, lag, dur: spin, fade: 0.5, way: -1, floorY: e.floorY, ease: 0.1,
                }))],
                ...[0.05, 0.36, 0.66].map((u) => [tell + spin * u, () => bm.at(e).playSlash(true)]),
                [tell + spin, () => { e.superArmor = false; }],
            ]);
            return {
                dur: tell + spin + 1.0, tell, armored: true,
                tells: [bm.ring(e.pos, far + 0.3, tell + 0.15)],
                turn: turnRound(tell, spin, turns),
                pose(b, rootQ, f) {
                    const t = f.kickAge;
                    const k = ease(t / 0.2) * (1 - ease((t - tell - spin - 0.1) / 0.4));
                    const s = ease((t - tell + 0.1) / 0.2);             // 0 hauled back at his side, 1 out ahead at arm's length
                    bend(f, b, rootQ, lerp(-0.1, -0.5, s) * k, lerp(-0.6, 0, s) * k);
                    _dir.set(-0.75, -0.25, -0.35).lerp(_v.set(0.0, 0.04, 1), s);
                    _hand.set(-0.36, 1.04, 0.1).lerp(_v.set(-0.02, 1.2, 0.42), s);
                    holdOut(f, b, rootQ, _dir, _hand, k, 0.26);
                },
                step(t, live) {
                    beats(t, live);
                    if (t < tell || t > tell + spin) return;
                    const p = g.player;
                    const dx = p.pos.x - e.pos.x;
                    const dz = p.pos.z - e.pos.z;
                    const r = Math.hypot(dx, dz) || 1;
                    const pace = r > 1.6 ? 2.6 : 0;                      // he comes on as he turns
                    e.vel.x = (dx / r) * pace;
                    e.vel.z = (dz / r) * pace * 0.8;
                    const now = haft() + lag;
                    if (live && was !== null && r > 0.9 && r < far + 0.45 && p.airY < 1.5 && bm.passed(e, was, now, -1)) bm.hit(e, { dmg: 1.0 });
                    was = now;
                },
            };
        },
    },

    /** Malchor splits the ground, and the fire runs. */
    firebreak: {
        cooldown: [6, 8.5],
        low: true,
        near: 2.1,
        when: (s) => s.adx < 9.5 && s.adz < 2.6,
        begin: (bm, e) => groundBreaker(bm, e, { lines: [0], length: 8.5, half: 0.75, dmg: 1.2 }),
    },

    /** The Grave King does the same with cold fire, three ways at once. */
    soulwave: {
        cooldown: [6.5, 9],
        low: true,
        near: 2.1,
        when: (s) => s.adx < 8.5 && s.adz < 2.8,
        begin: (bm, e) => groundBreaker(bm, e, { lines: [-0.36, 0, 0.36], length: 7.6, half: 0.6, dmg: 1.1 }),
    },

    /** Gorrun sweeps the beacon round, and three burning coals fly out of it. */
    lamps: {
        cooldown: [5.5, 8],
        near: 1.8,
        when: (s) => s.adx < 9.5,
        begin(bm, e) {
            const g = bm.game;
            const p = g.player;
            const tell = 0.72 / e.attackTempo;
            const { min, max } = g.fightArena();
            const { dir } = bm.aim(e, 0.6);
            const hex = e.bossMagic.colorHex;
            // One at his feet, one where he would back away to, one where he would come forward.
            const marks = [[0, 0], [2.3, -0.9], [-2.1, 1.0]].map(([x, z], i) => ({
                to: new THREE.Vector3(clamp(p.pos.x + p.vel.x * 0.35 + dir * x, min + 0.8, max - 0.8), e.floorY, clamp(p.pos.z + z * (p.pos.z > 0 ? 1 : -1), ROAD_MIN_Z + 0.6, ROAD_MAX_Z - 0.6)),
                flight: 0.62 + i * 0.16,
            }));
            return {
                dur: tell + 0.75, tell, armored: true, clip: 'Attack1', loop: false, clipSpeed: 0.84 / tell,
                tells: marks.map((m) => bm.ring(m.to, 1.2, tell + m.flight, hex)),
                step: timeline([[tell, () => {
                    e.superArmor = false;
                    const from = e.swordRig.group.localToWorld(new THREE.Vector3(0, e.swordRig.bladeLen * 0.85, 0));
                    g.vfx.glowPuff(from, { color: hex, size: 1.6, grow: 1.2, life: 0.25, opacity: 0.9 });
                    for (const m of marks) bm.lob(e, from, m.to, { flight: m.flight, radius: 1.3, hex, palette: bm.paletteOf(e), dmg: 0.95 });
                    bm.at(e).playMagic('fire');
                }]]),
            };
        },
    },

    /** Zereth levels the glaive and crosses the ford behind it. */
    lunge: {
        cooldown: [4.4, 6.8],
        near: 2.4,
        when: (s) => s.adx < 6.8 && s.adz < 1.7,
        begin(bm, e) {
            const g = bm.game;
            const tell = 0.64 / e.attackTempo;
            const { a, dir, dist } = bm.aim(e, 0.34);
            const { min, max } = g.fightArena();
            const run = Math.min(dist + 0.8, 5.6);                     // he does not stop at the man, but runs on through where he stood
            const quick = 17;
            const from = e.pos.x;
            let over = false;
            let struck = false;
            const beats = timeline([[tell, () => {
                bm.at(e).playAxeThrow();
                g.graveFx.spawnDirtBurst(e.pos.x - dir * 0.4, e.pos.z, 0.7);
                e.superArmor = false;                                  // from here a parry stops him
            }]]);
            return {
                dur: tell + 1.0, tell, armored: true, clip: 'BlockIdle',
                tells: [bm.line(e, a, 0.7, run + 1.9, 1.0, tell + 0.08, 0x7ad0ff)],
                pose(b, rootQ, f) {
                    const t = f.kickAge;
                    const k = ease(t / 0.2) * (1 - ease((t - tell - 0.66) / 0.3));
                    const s = ease((t - tell) / 0.08);                  // 0 drawn back past his hip, 1 thrust out
                    const h = heading(f, a);
                    bend(f, b, rootQ, lerp(-0.1, 0.12, s) * k, lerp(-0.55, 0.3, s) * k);
                    _dir.set(Math.sin(h), 0.02, Math.cos(h));
                    _hand.set(-0.16, 1.06, -0.04).lerp(_v.set(0.34 * Math.sin(h), 1.2, 0.43 * Math.cos(h)), s);
                    holdOut(f, b, rootQ, _dir, _hand, k, 0.34);
                },
                step(t, live) {
                    beats(t, live);
                    if (t < tell || over) return;
                    const p = g.player;
                    const gone = Math.abs(e.pos.x - from);
                    const next = e.pos.x + dir * 0.5;
                    if (gone >= run || t > tell + 0.42 || struck || next < min + 0.4 || next > max - 0.4) {
                        over = true;
                        e.vel.x *= 0.25;
                        return;
                    }
                    e.vel.x = Math.cos(a) * quick;
                    e.vel.z = Math.sin(a) * quick;
                    const ahead = (p.pos.x - e.pos.x) * dir;
                    if (live && ahead > -0.3 && ahead < 2.7 && Math.abs(p.pos.z - e.pos.z) < 0.85 && p.airY < 1.2 && p.isHittable()) {
                        struck = true;
                        bm.hit(e, { dmg: 1.3 });
                    }
                },
            };
        },
    },

    /** A Reaver goes up with his axe behind his head and comes down on a man. */
    leap: {
        cooldown: [6, 9],
        near: 2.4,
        when: (s) => s.adx < 7 && s.adz < 2.6,
        begin(bm, e) {
            const g = bm.game;
            const p = g.player;
            const tell = 0.5 / e.attackTempo;
            const flight = 0.56;
            const { min, max } = g.fightArena();
            const { dir } = bm.aim(e, 0.8);
            const to = new THREE.Vector3(clamp(p.pos.x + p.vel.x * 0.25 - dir * 0.9, min + 0.8, max - 0.8), e.floorY, clamp(p.pos.z, ROAD_MIN_Z + 0.4, ROAD_MAX_Z - 0.4));
            const mark = new THREE.Vector3(to.x + dir * 0.7, to.y, to.z);
            const beats = timeline([
                [tell, () => {
                    e.onGround = false;
                    e.vel.y = 14 * flight;
                    bm.at(e).playAxeThrow();
                    g.graveFx.spawnDirtBurst(e.pos.x, e.pos.z, 0.6);
                }],
                [tell + flight, (live) => {
                    e.superArmor = false;
                    e.vel.x = e.vel.z = 0;
                    g.graveFx.spawnDirtBurst(mark.x, mark.z, 1.3);
                    g.graveFx.spawnScar(mark.x, mark.z, 1.3, 7);
                    g.vfx.spawnShockwave(mark, 2.0, e.toneHex, 0.42);
                    bm.at(e).playMeteorImpact();
                    g.addCameraShake(0.32, 0.3);
                    if (live) bm.hitRound(e, mark, 1.75, 0.6, { dmg: 1.35, unblockable: true });
                }],
            ]);
            return {
                dur: tell + flight + 0.75, tell: tell + flight, armored: true,
                clip: 'JumpAttack', loop: false, clipSpeed: LEAP_BLOW / (tell + flight),
                tells: [bm.ring(mark, 1.75, tell + flight)],
                step(t, live) {
                    beats(t, live);
                    if (t < tell || t >= tell + flight) return;
                    const left = Math.max(0.03, tell + flight - t);
                    e.vel.x = clamp((to.x - e.pos.x) / left, -14, 14);
                    e.vel.z = clamp((to.z - e.pos.z) / left, -8, 8);
                },
            };
        },
    },
};

const stand = () => {};

// =============================================================================

export class BossMoves {
    constructor(game) {
        this.game = game;
        this.bosses = new Map();       // boss -> what he has left: cooldowns, calls, his horn
        this.clear();
    }

    /** Off the field with everything (the effects themselves go with VfxManager.clear). */
    clear() {
        for (const f of this.fires || []) this.game.vfx.group.remove(f.light);
        for (const t of this.thrown || []) this.game.vfx.group.remove(t.obj, t.light);
        this.bosses.clear();
        this.runs = [];                // moves being made now: { e, move }
        this.fires = [];               // fire running along the ground
        this.thrown = [];              // coals in the air
        this.coming = [];              // men called and not yet on the field
        this.reserve = [];             // men built while the chapter loaded: { key, man }
        this.building = false;
        this.routed = false;           // the last boss is down and his men are running
        this.fleeing = new Map();      // each of them -> { wait, t, dir }
    }

    /** Men are on their way, so the fight is not over. */
    get mustering() {
        return this.building || this.coming.length > 0;
    }

    /** Everything a boss fight shows that nothing else does, so its shaders and buffers are ready before it starts. */
    warmUpRoots() {
        const g = new THREE.Group();
        const horn = buildHorn();
        horn.visible = true;
        g.add(horn);
        return [g];
    }

    of(e) {
        let o = this.bosses.get(e);
        if (!o) {
            // The second of a pair waits longer, so they do not do everything together.
            const late = this.bosses.size * 3.5;
            o = { cool: {}, gap: 2 + late * 0.5, callIn: 6 + late + Math.random() * 2, calls: SPARE_CALLS[this.game.difficulty.id], must: false, phase: 1, last: '', due: 0, horn: null };
            for (const m of e.moves || []) o.cool[m] = late * 0.5 + 1.5 + Math.random() * 2.5;
            this.bosses.set(e, o);
        }
        return o;
    }

    hornFor(e) {
        const o = this.of(e);
        if (!o.horn) {
            o.horn = buildHorn();
            e.root.add(o.horn);
        }
        return o.horn;
    }

    // ---- his turn -----------------------------------------------------------------

    /**
     * The director offers a boss his turn.
     * @param {object} s adx, adz, dist to the hero; aggr, how hard the fight is being pressed
     * @returns {boolean} whether he took it
     */
    tryMove(e, b, dt, s) {
        if (e.isBusy() || this.routed) return false;
        const g = this.game;
        const o = this.of(e);
        const men = this.wantsMen(e, o, s);
        if (men > 0 && (o.must || Math.random() < dt * 1.6)) return this.call(e, o, men);
        if (!e.moves || o.gap > 0 || g.director.playerDown || !g.player.isHittable() || g.grapple.on) return false;
        // He is only free to choose for a few tenths of a second at a time. The longer a blow of his own has been
        // ready, the surer he is to make it in the next of them.
        if (Math.random() > dt * 2.6 * s.aggr * (1 + 3 * o.due)) return false;
        let ready = e.moves.filter((m) => o.cool[m] <= 0 && MOVES[m].when(s));
        if (ready.length > 1) ready = ready.filter((m) => m !== o.last);
        if (!ready.length) return false;
        const name = ready[Math.floor(Math.random() * ready.length)];
        if (s.adx >= (MOVES[name].near || 0)) return this.perform(e, name, b);
        return this.giveGround(e, o, name, b);
    }

    /** A blow of his own has been ready for a while and would reach: his slam and his barrage wait for it. */
    owes(e, s) {
        const o = this.bosses.get(e);
        return Boolean(o && e.moves && o.due > 0.8 && e.moves.some((m) => o.cool[m] <= 0 && MOVES[m].when(s)));
    }

    /** A man at his chest leaves him no room to swing: he springs back from him, and the blow follows. */
    giveGround(e, o, name, b) {
        const g = this.game;
        const away = e.pos.x >= g.player.pos.x ? 1 : -1;
        const { min, max } = g.fightArena();
        const hop = 0.34;
        const far = Math.min(3.0, away > 0 ? max - 0.6 - e.pos.x : e.pos.x - min - 0.6);
        o.gap = 1.1;
        if (far < 1.4) return false;              // his back is to the wall
        e.facingRight = away < 0;
        const beats = timeline([[0.05, () => {
            e.onGround = false;
            e.vel.y = 14 * hop;
            g.graveFx.spawnDirtBurst(e.pos.x, e.pos.z, 0.5);
            this.at(e).playAxeThrow();
        }]]);
        let landed = false;
        return this.start(e, {
            dur: 0.05 + hop + 0.06, armored: true, clip: 'BlockIdle',   // braced, or the next cut of a man this close would always stop him
            pose(bones, rootQ, f) { bend(f, bones, rootQ, 0.34 * Math.sin(Math.PI * Math.min(1, f.kickAge / (hop + 0.1))), 0); },
            step(t, live) {
                beats(t, live);
                e.vel.x = t > 0.05 && t < 0.05 + hop ? (away * far) / hop : 0;
                landed = t > 0.05 + hop - 0.03;
            },
            end: () => {
                e.vel.x = 0;
                // Caught in the air, he forgets what he meant to do.
                if (landed && !e.isBusy() && !g.director.playerDown && g.player.isHittable()) this.perform(e, name, b);
            },
        });
    }

    /** Make one of his blows now. */
    perform(e, name, b = e.brain) {
        const g = this.game;
        const def = MOVES[name];
        const o = this.of(e);
        const move = def.begin(this, e);
        if (!this.start(e, move)) return false;
        o.last = name;
        o.cool[name] = within(def.cooldown) / (e.enraged ? 1.35 : 1);
        // In between he swings, calls, and brings down his barrage. Two bosses at once share the danger out.
        const pair = g.bossFoes.filter((f) => f.isAlive()).length > 1;
        const others = [e.canSlam, e.bossMagic, e.hasFireball].filter(Boolean).length;   // what else he has to hurt a man with
        o.gap = move.dur + (within(PAUSE) * (pair ? 2.2 : 1) * (0.8 + 0.2 * others)) / (Math.sqrt(g.difficulty.aggression) * (e.enraged ? 1.2 : 1));
        e.bossMagicCooldown = Math.max(e.bossMagicCooldown, move.dur + 2.6);   // the barrage does not fall on top of it
        if (b) b.lastMove = name;
        g.director.sinceAnyEnemyAttack = 0;
        g.onEnemyAttackTell(e, true);
        if (def.low) g.hintOnce('low', 'Jump over what runs along the ground, or step off its line', 5);
        else g.hintOnce('mark', 'The blow lands where the ground is lit. Be somewhere else', 5);
        return true;
    }

    start(e, move) {
        move.tell = move.tell || 0;
        move.pose = move.pose || stand;
        move.tells = move.tells || [];
        if (!e.enemySpecial(move)) {
            for (const t of move.tells) this.game.vfx.dropTell(t);
            return false;
        }
        this.runs.push({ e, move });
        return true;
    }

    // ---- his men ------------------------------------------------------------------

    /** Build the men this chapter's boss will call, so that no frame of the fight has to. */
    async stock(stage) {
        const g = this.game;
        const seq = g.loadSeq;
        const caller = stage.waves.flatMap((w) => (w.boss ? w.enemies : [])).map((k) => ENEMY_ARCHETYPES[k]).find((a) => a && a.summons);
        if (!caller) return;
        const { men } = caller.summons;
        for (let i = 0; i < MEN[g.difficulty.id] * 2; i++) {
            const key = men[i % men.length];
            const man = await g.createEnemy(key, 0, 0, 1);
            if (seq !== g.loadSeq) return;
            this.reserve.push({ key, man });
        }
    }

    followers() {
        return this.game.enemies.filter((m) => !m.isBoss && m.isAlive() && m.role !== 'captive');
    }

    /** How many he would call right now: none if he has enough, or no chance to. */
    wantsMen(e, o, s) {
        if (!e.summons) return 0;
        const { difficulty, director } = this.game;
        const room = Math.min(MEN[difficulty.id], e.summons.most || 9) - this.followers().length - this.coming.length - (this.building ? 1 : 0);
        const n = Math.min(room, o.phase >= 3 ? 3 : 2);
        if (o.must) {
            if (n < 1) o.must = false;       // he has his men about him already
            return n;
        }
        if (o.calls <= 0 || o.callIn > 0 || n < 2) return 0;
        // Nobody lifts a horn with a sword at his throat.
        return s.dist > 2.7 || director.playerDown ? n : 0;
    }

    call(e, o, n) {
        const g = this.game;
        const { how = 'horn', cry } = e.summons;
        const forced = o.must;
        let sounded = false;
        const move = CALLS[how](this, e, () => {
            sounded = true;
            o.must = false;
            o.callIn = 13 + Math.random() * 4;
            if (!forced) o.calls--;
            this.muster(e, n);
        });
        // After a rage nothing stops him. At any other time a blow in time does.
        move.armored = forced;
        const { end } = move;
        move.end = () => {
            if (end) end();
            if (sounded) return;
            o.must = false;
            o.callIn = 5;
            if (e.isAlive()) g.hud.banner('No one heard him', { style: 'small', dur: 1.3 });
            g.hud.setBossCast('');
        };
        if (!this.start(e, move)) return false;
        o.gap = Math.max(o.gap, move.dur + 0.6);
        e.facingRight = g.player.pos.x >= e.pos.x;
        g.hud.banner(cry, { style: 'small danger', dur: 1.9 });
        g.hud.setBossCast('Calling his men', 1.8);
        if (!forced) g.hintOnce('call', 'Strike him before the call is out and nobody comes', 5);
        return true;
    }

    /** They come one after another, not as a block (and no frame has to build more than one of them). */
    muster(e, n) {
        const { men } = e.summons;
        for (let i = 0; i < n; i++) this.coming.push({ boss: e, key: men[i % men.length], i, wait: 0.12 + i * 0.3 });
    }

    async bringOn({ boss, key, i }) {
        const g = this.game;
        const seq = g.loadSeq;
        const rises = ENEMY_ARCHETYPES[key].rises;
        this.building = true;
        try {
            const p = g.player.pos;
            // From behind him first, then from behind the hero.
            let side = (boss.pos.x >= p.x ? 1 : -1) * (i % 2 ? -1 : 1);
            const rank = Math.floor(i / 2);
            let x;
            let z;
            if (rises) {
                const { min, max } = g.fightArena();
                x = clamp(p.x + side * (2.5 + rank * 1.3 + Math.random() * 0.7), min + 1.2, max - 1.2);
                z = clamp(p.z + (i % 2 ? 1 : -1) * (0.6 + Math.random() * 0.9), ROAD_MIN_Z + 0.5, ROAD_MAX_Z - 0.5);
            } else {
                const off = g.outOfSight();
                if (side < 0 && g.camX - off < g.stageMinX - 2.5) side = 1;
                x = g.entryX(side) + side * rank * 1.5;
                z = clamp(boss.pos.z * 0.4 + ((i % 3) - 1) * 1.5, ROAD_MIN_Z + 0.5, ROAD_MAX_Z - 0.5);
            }
            const ready = this.reserve.findIndex((r) => r.key === key);
            let man;
            if (ready >= 0) {
                ({ man } = this.reserve.splice(ready, 1)[0]);
                const { terrain } = g.world;
                if (terrain) x = terrain.safeX(x, side);
                man.flankSide = side;
                man.setPosition(x, terrain ? terrain.surface(x, z) : 0, z);
                man.setFacingInstant(x < p.x);
            } else man = await g.createEnemy(key, x, z, side);
            if (seq !== g.loadSeq || this.routed) return;
            g.playGroup.add(man.root);
            g.enlistEnemy(man);
            if (rises) {
                man.beginRise(0.2);
                g.vfx.spawnGroundTell(new THREE.Vector3(man.pos.x, 0, man.pos.z), 0.85, 0.6, boss.toneHex);
            } else {
                man.brain.state = 'ENTER';
            }
        } finally {
            if (seq === g.loadSeq) this.building = false;
        }
    }

    /** He has been beaten into his next rage (Game.onBossPhase): the men come with it. */
    onPhase(e, phase) {
        if (!e.isBoss) return;
        const o = this.of(e);
        o.phase = phase;
        o.must = Boolean(e.summons);
        o.gap = Math.max(o.gap, 0.6);
    }

    /** The last of the bosses is down. Whoever is left has nobody to fight for, and runs at once. */
    rout() {
        if (this.routed) return;
        const g = this.game;
        this.routed = true;
        this.coming.length = 0;
        if (g.grapple.on) g.grapple.end();
        if (this.followers().length) g.hud.banner('They break and run', { style: 'small', dur: 1.6 });
    }

    // ---- every frame --------------------------------------------------------------

    update(dt) {
        const g = this.game;
        const live = g.mode === 'PLAYING' && g.magicFreezeTimer <= 0;
        for (const o of this.bosses.values()) {
            o.gap -= dt;
            o.callIn -= dt;
            let ready = false;
            for (const m in o.cool) {
                o.cool[m] -= dt;
                if (o.cool[m] <= 0) ready = true;
            }
            o.due = ready && o.gap <= 0 ? o.due + dt : 0;
        }
        for (let i = this.runs.length - 1; i >= 0; i--) {
            const { e, move } = this.runs[i];
            if (e.state === 'SPECIAL' && e.special === move) {
                move.step(e.kickAge, live, dt);
                continue;
            }
            // Over, or broken off by a blow.
            this.runs.splice(i, 1);
            for (const t of move.tells) g.vfx.dropTell(t);
            if (move.turn) e.currentYaw = wrap(e.currentYaw);
            if (e.swordRig && e.swordRig.lash) e.swordRig.lash.rope.release();
            if (move.end) move.end();
        }
        this.burn(dt, live);
        this.fly(dt, live);
        for (const c of this.coming) c.wait -= dt;
        if (!this.building && this.coming.length && this.coming[0].wait <= 0 && g.mode === 'PLAYING') this.bringOn(this.coming.shift());
        if (this.routed) this.runAway(dt);
    }

    /**
     * Everybody still on the field makes for the nearer edge of it and is gone: the men, the risen dead and
     * the hounds, and anybody who was only just arriving.
     */
    runAway(dt) {
        const g = this.game;
        const awayFrom = (pos) => Math.sign(pos.x - g.player.pos.x) || 1;
        for (const e of this.followers()) {
            let f = this.fleeing.get(e);
            if (!f) this.fleeing.set(e, f = { wait: Math.random() * 0.25, t: 0, dir: 0 });
            f.wait -= dt;
            if (e.state === 'KNOCKDOWN') e.stateTimer = Math.min(e.stateTimer, 0.3);      // fear gets a man up quickly
            if (f.wait > 0 || HELD_UP.has(e.state)) continue;
            f.t += dt;
            f.dir = f.dir || awayFrom(e.pos);
            if (e.state !== 'FLEE') {
                e.state = 'FLEE';
                e.stateTimer = 0;
                e.superArmor = e.charging = e.pendingSlam = e.pendingArrowFire = false;
                if (e.isBlocking) e.setBlocking(false);
                if (e.bowFlameGroup) e.bowFlameGroup.visible = false;
                e.playAnim('Run', true, 1.4, 0.12);
            }
            e.facingRight = f.dir > 0;
            e.vel.x = f.dir * Math.max(6.5, e.runSpeed * 1.3) * Math.min(1, 0.35 + f.t * 2);
            e.vel.z = 0;
            if (Math.abs(e.pos.x - g.camX) > g.outOfSight() + 0.4 || f.t > 5) e.removed = true;
        }
        for (const d of g.wildDogs) {
            if (!d.alive) continue;
            if (d.state !== 'FLEE' && d.state !== 'HURT') d.flee(awayFrom(d.pos));
            if (Math.abs(d.pos.x - g.camX) > g.outOfSight() + 1.4) d.removed = true;
        }
    }

    // ---- marks on the ground ---------------------------------------------------------

    /** Turn him to the hero, and say where the blow should go: no more than `most` off the line of the road. */
    aim(e, most) {
        const p = this.game.player;
        const dx = p.pos.x + p.vel.x * 0.12 - e.pos.x;
        const dz = p.pos.z + p.vel.z * 0.12 - e.pos.z;
        const dir = dx >= 0 ? 1 : -1;
        e.facingRight = dir > 0;
        const off = clamp(Math.atan2(dz, Math.max(0.6, Math.abs(dx))), -most, most);
        return { dir, a: dir > 0 ? off : Math.PI - off, dist: Math.hypot(dx, dz) };
    }

    line(e, a, from, length, width, dur, hex = 0xff4a20) {
        return this.game.vfx.spawnStripTell(spot(e.pos, a, from, e.floorY), a, length - from, width, dur, hex);
    }

    ring(at, radius, dur, hex = 0xff4a20) {
        return this.game.vfx.spawnGroundTell(at, radius, dur, hex);
    }

    // ---- blows ----------------------------------------------------------------------

    hit(e, { dmg = 1, heavy = true, unblockable = false, from = e.pos } = {}) {
        const g = this.game;
        const dir = g.player.pos.x >= from.x ? 1 : -1;
        return g.applyDamageToPlayer(e.damage * dmg * (e.enraged ? 1.15 : 1), dir, heavy, unblockable, e);
    }

    /** Whoever stands on the line from him at world angle `a`, between `near` and `far` metres out. */
    hitAlong(e, a, near, far, half, o) {
        const p = this.game.player;
        const dx = p.pos.x - e.pos.x;
        const dz = p.pos.z - e.pos.z;
        const along = dx * Math.cos(a) + dz * Math.sin(a);
        const across = Math.abs(dz * Math.cos(a) - dx * Math.sin(a));
        if (along > near && along < far && across < half && p.airY < 1.1) this.hit(e, o);
    }

    hitRound(e, at, radius, height, o) {
        const p = this.game.player;
        if (Math.hypot(p.pos.x - at.x, p.pos.z - at.z) < radius && p.airY < height) this.hit(e, { ...o, from: at });
    }

    /** Has something going round him gone by the hero, on its way from angle `was` to angle `now`? `way` is the sense it turns in. */
    passed(e, was, now, way) {
        const p = this.game.player;
        const to = Math.atan2(p.pos.z - e.pos.z, p.pos.x - e.pos.x);
        const before = wrap(was - to) * way;
        const after = wrap(now - to) * way;
        return before < 0 && after >= 0 && after - before < Math.PI;
    }

    // ---- fire -------------------------------------------------------------------------

    paletteOf(e) {
        const m = e.bossMagic;
        return firePalette(m ? m.colorHex : e.toneHex, m ? m.coreHex : 0xfff0c0);
    }

    /** Fire that runs off along the ground from `from` at world angle `a` and burns whoever it runs over. */
    groundFire(e, from, a, { length = 8, speed = 10, half = 0.7, dmg = 1, hex, palette, bright = 1 }) {
        const light = new VirtualLight(hex, 34 * bright, 7, 1.7);
        light.position.copy(from).setY(from.y + 1);
        this.game.vfx.group.add(light);
        this.fires.push({ e, from, a, length, speed, half, dmg, hex, palette, bright, light, at: 0, lit: 0, struck: false, out: 0 });
    }

    burn(dt, live) {
        const { vfx, world, player: p, graveFx } = this.game;
        for (let i = this.fires.length - 1; i >= 0; i--) {
            const f = this.fires[i];
            f.at = Math.min(f.length, f.at + f.speed * dt);
            const c = Math.cos(f.a);
            const s = Math.sin(f.a);
            while (f.lit <= f.at) {
                const at = spot(f.from, f.a, f.lit);
                at.y = world.terrain ? world.terrain.surface(at.x, at.z) : f.from.y;
                const over = Math.abs(at.y - f.from.y) > 0.6 || at.z < ROAD_MIN_Z - 0.5 || at.z > ROAD_MAX_Z + 0.5;     // off the road, or down a pit
                if (over) { f.at = f.length; break; }
                const side = (Math.random() - 0.5) * f.half * 0.7;
                at.x -= s * side;
                at.z += c * side;
                at.y += 0.03;
                // Low and broad by turns with tall and narrow, so that the line burns as one fire
                const step = Math.round(f.lit / 0.42);
                const low = step % 2 === 1;
                vfx.burnFlame(at, f.palette, { width: f.half * (low ? 1.9 : 1.05) * (0.85 + Math.random() * 0.4), height: low ? 0.5 + Math.random() * 0.4 : 1.15 + Math.random() * 0.85, round: 1, life: 0.5 + Math.random() * 0.35, intensity: 2.2 * f.bright, speed: 2.1, flare: 0.14 });
                // Haze between the tongues
                if (!low) vfx.glowPuff(at.clone().setY(at.y + 0.3), { color: f.palette.mid.getHex(), size: f.half * 3.2, grow: 1.15, life: 0.6, opacity: 0.3 * f.bright });
                if (step % 3 === 0) {
                    graveFx.spawnScar(at.x, at.z, f.half * 0.95, 4);
                    vfx.burst(at, { color: f.hex, count: 5, speed: 2.6, up: 4.5, gravity: 11, size: 0.045, life: 0.5 });
                }
                f.lit += 0.42;
            }
            if (f.at < f.length) {
                f.light.position.x = f.from.x + c * f.at;
                f.light.position.z = f.from.z + s * f.at;
                const dx = p.pos.x - f.from.x;
                const dz = p.pos.z - f.from.z;
                const along = dx * c + dz * s;
                const across = Math.abs(dz * c - dx * s);
                if (live && !f.struck && along < f.at + 0.35 && along > f.at - 0.9 && along > -1 && across < f.half && p.airY < 0.55 && p.isHittable()) {
                    f.struck = true;
                    this.hit(f.e, { dmg: f.dmg, unblockable: true, from: f.from });
                }
                continue;
            }
            f.out += dt;
            f.light.intensity = 34 * f.bright * Math.max(0, 1 - f.out / 0.4);
            if (f.out > 0.4) {
                vfx.group.remove(f.light);
                this.fires.splice(i, 1);
            }
        }
    }

    /** A burning coal thrown in an arc, to burst where it comes down. */
    lob(e, from, to, { flight, radius, hex, palette, dmg }) {
        const { vfx } = this.game;
        const obj = new THREE.Group();
        const coal = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(2.4), fog: false }));
        const tail = makeFlame({ palette, width: 0.62, height: 1.25, intensity: 2.3, speed: 2.6 });
        obj.add(coal, tail);
        obj.position.copy(from);
        const light = new VirtualLight(hex, 18, 6, 1.7);
        light.position.copy(from);
        vfx.group.add(obj, light);
        this.thrown.push({ e, from: from.clone(), to, flight, radius, hex, palette, dmg, obj, tail, light, t: 0 });
    }

    fly(dt, live) {
        const g = this.game;
        for (let i = this.thrown.length - 1; i >= 0; i--) {
            const c = this.thrown[i];
            c.t += dt;
            const u = Math.min(1, c.t / c.flight);
            _v.copy(c.obj.position);
            c.obj.position.lerpVectors(c.from, c.to, u);
            c.obj.position.y += 4 * 1.5 * u * (1 - u);
            c.light.position.copy(c.obj.position);
            // The flame streams out behind it.
            _v.sub(c.obj.position);
            if (_v.lengthSq() > 1e-6) c.tail.material.uniforms.uAxis.value.copy(_v.normalize());
            if (u < 1) continue;
            this.thrown.splice(i, 1);
            g.vfx.group.remove(c.obj, c.light);
            c.obj.children[0].geometry.dispose();
            for (const m of c.obj.children) m.material.dispose();
            g.vfx.spawnFireImpact(c.to, c.palette, c.hex, 0.72);
            this.at(c.e, c.to.x).playMeteorImpact();
            g.addCameraShake(0.18, 0.15);
            if (live) this.hitRound(c.e, c.to, c.radius, 0.7, { dmg: c.dmg, unblockable: true });
        }
    }

    /** Where a sound he makes is heard from. */
    at(e, x = e.pos.x) {
        return this.game.sound.at(this.game.panAt(x));
    }
}

/** For trying a move out by name. */
export const BOSS_MOVES = Object.keys(MOVES);
