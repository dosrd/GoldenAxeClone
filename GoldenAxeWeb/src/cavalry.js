import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { withRetry } from './loadRetry.js';
import { ROAD_MIN_Z, ROAD_MAX_Z } from './world.js';
import { lightAsFighter } from './render/lights.js';

/**
 * The Horde's riders.
 *
 * A rider fights with his horse: he stands off, it rears while the line of the charge lights up on the
 * road, and it comes down that line to ride the hero under. Nothing reaches him from the ground. He is
 * taken off by a blow or an arrow from a jump (or by the hero's power); then the horse runs away and he
 * gets up and fights on foot like any other soldier, as the game's director tells him.
 *
 * While he rides, the man is an ordinary Fighter3D in the state MOUNTED: alive, but not to be hit, pushed
 * or commanded by anybody else. A horse without a rider harms nobody and is never one of the enemies.
 *
 * Headings are turns about the upright axis: 0 looks along +Z, toward the camera, and +90 degrees along +X.
 */

const MODEL = 'assets/models/BronzeHorse_Meshy.glb';
//   rear   seconds the horse is up before it charges      tell   ...of which the line is lit
//   speed  of the charge, m/s      rest   seconds between one charge and the next
//   clear  how high the hero's feet must be for the horse to pass under him
const RIDE = {
    story: { rear: 1.1, tell: 1.0, speed: 9.5, rest: 3.0, clear: 0.8 },
    warrior: { rear: 0.95, tell: 0.75, speed: 11, rest: 2.2, clear: 1.0 },
    champion: { rear: 0.85, tell: 0.55, speed: 12.5, rest: 1.6, clear: 1.0 },
};
const STANDOFF = 7;           // how far from the hero he turns to charge
const STRIKE_HEIGHT = 0.6;    // the hero's feet at least this high for a blow to reach the man
const FRONT = 1.25;           // the horse's chest and croup, from the saddle
const BACK = -1.1;
const HALF_WIDTH = 0.8;       // how near its line the hero is caught; the lit strip is as wide as this
const BODY = 0.4;             // half the horse's own width, for whoever walks into it
const VIEW = 7.6;             // how far from the middle of the screen he may stand
const TURN = 2.4;             // radians a second
const PI = Math.PI;

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;
const wrap = (a) => a - 2 * PI * Math.round(a / (2 * PI));
const AXIS_X = V(1, 0, 0);
const _v = V();
const _v2 = V();
const _q = new THREE.Quaternion();
const _body = new THREE.Quaternion();
const _half = new THREE.Quaternion();

const loader = new GLTFLoader();
let loading = null;

export function preloadCavalry() {
    if (!loading) {
        const pending = withRetry(() => loader.loadAsync(MODEL));
        loading = pending;
        // A load that failed for good must not be remembered, or the chapter could never be retried.
        pending.catch(() => { if (loading === pending) loading = null; });
    }
    return loading;
}

// ---------------------------------------------------------------------------
const GAITS = ['Walk', 'Trot', 'Gallop'];
const reinMat = new THREE.LineBasicMaterial({ color: 0x2c1a10 });
const REIN_STEPS = 10;

export class Horse {
    constructor(gltf) {
        this.root = new THREE.Group();
        const model = SkeletonUtils.clone(gltf.scene);
        this.root.add(model);
        this.node = {};
        model.traverse((o) => {
            this.node[o.name] = o;
            if (!o.isMesh) return;
            o.castShadow = true;
            o.receiveShadow = true;
            o.frustumCulled = false;
        });
        lightAsFighter(model);
        this.mixer = new THREE.AnimationMixer(model);
        this.clips = {};
        this.pace = {};
        for (const c of gltf.animations) {
            this.clips[c.name] = this.mixer.clipAction(c);
            const road = c.tracks.find((t) => t.name === 'RootMotion.position');
            if (GAITS.includes(c.name) && road) this.pace[c.name] = road.values[road.values.length - 1] / c.duration;
        }
        this.reins = new THREE.LineSegments(new THREE.BufferGeometry(), reinMat);
        this.reins.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(REIN_STEPS * 2 * 2 * 3), 3));
        this.reins.frustumCulled = false;
        this.pos = this.root.position;
        this.yaw = 0;
        this.v = 0;
        this.turning = 0;       // radians a second, this frame
        this.bank = 0;
        this.rearing = 0;       // seconds of it left
        this.name = '';
        this.beat = 0;
        this.free = false;      // may leave the road: the raid in the opening comes down out of the hills
        this.play('Idle', 0);
        this.mixer.update(Math.random() * 3);
    }

    play(name, fade = 0.22, once = false) {
        if (this.name === name && !once) return;
        const next = this.clips[name];
        const was = this.action;
        const stride = was && GAITS.includes(name) && GAITS.includes(this.name) ? was.time / was.getClip().duration : 0;
        next.reset().setEffectiveWeight(1).setEffectiveTimeScale(1);
        next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
        next.clampWhenFinished = once;
        next.time = stride * next.getClip().duration;      // the legs stay in step from one gait to the next
        next.play();
        if (was && was !== next) {
            if (fade) was.crossFadeTo(next, fade, false);
            else was.stop();
        }
        this.action = next;
        this.name = name;
    }

    rear(dur) {
        this.play('RearUp', 0.1, true);
        this.action.setEffectiveTimeScale(this.action.getClip().duration / dur);
        this.rearing = dur;
    }

    /** Turn toward `heading`; `way` (-1, 1) picks the side while there is still most of a turn to make. */
    steer(dt, heading, rate, way = 0) {
        const left = wrap(heading - this.yaw);
        const dir = way && Math.abs(left) > 1.8 ? way : Math.sign(left);
        const step = dir * Math.min(rate * dt, Math.abs(left) || 0);
        this.yaw = wrap(this.yaw + step);
        this.turning = dt > 0 ? step / dt : 0;
        return Math.abs(wrap(heading - this.yaw));
    }

    haste(dt, want, up = 12, down = 14) {
        this.v = want > this.v ? Math.min(want, this.v + up * dt) : Math.max(want, this.v - down * dt);
    }

    /** One frame on, at the speed and heading it has. @returns {boolean} whether a stride of a gallop or trot began */
    update(dt) {
        this.pos.x += Math.sin(this.yaw) * this.v * dt;
        this.pos.z += Math.cos(this.yaw) * this.v * dt;
        if (!this.free) this.pos.z = clamp(this.pos.z, ROAD_MIN_Z + 0.2, ROAD_MAX_Z - 0.2);
        if (this.rearing > 0) {
            this.rearing -= dt;
        } else if (this.v > 0.25) {
            const gait = this.v > 7.4 ? 'Gallop' : this.v > 2.7 ? 'Trot' : 'Walk';
            this.play(gait);
            this.action.setEffectiveTimeScale(this.v / this.pace[gait]);
        } else if (Math.abs(this.turning) > 0.4) {
            this.play(this.turning > 0 ? 'TurnLeft' : 'TurnRight', 0.15);
            this.action.setEffectiveTimeScale(Math.abs(this.turning) / (PI / 3));
        } else {
            this.play('Idle', 0.3);
        }
        this.mixer.update(dt);
        this.bank += (clamp(this.v * this.turning * 0.018, -0.16, 0.16) - this.bank) * Math.min(1, dt * 7);
        this.root.rotation.set(0, this.yaw, -this.bank, 'YXZ');
        this.turning = 0;
        const beat = this.action.time;
        const struck = this.rearing <= 0 && this.v > 2.7 && beat < this.beat;
        this.beat = beat;
        return struck;
    }

    /** Where `pos` is in the horse's own frame: ahead of the saddle, and off its line. */
    where(pos) {
        const dx = pos.x - this.pos.x;
        const dz = pos.z - this.pos.z;
        const s = Math.sin(this.yaw);
        const c = Math.cos(this.yaw);
        return { ahead: dx * s + dz * c, aside: dx * c - dz * s };
    }

    /** From both ends of the bit, along the neck, to the rider's hand; or to the saddle bow when nobody holds them. */
    drawReins(hand) {
        const arr = this.reins.geometry.attributes.position.array;
        const end = hand ? hand.getWorldPosition(V()) : this.node.Saddle.localToWorld(V(0, 0.08, 0.3));
        let k = 0;
        for (const s of ['L', 'R']) {
            const bit = this.node[`Bit${s}`].getWorldPosition(V());
            const neck = this.node[`Rein${s}`].getWorldPosition(V());
            const curve = new THREE.CatmullRomCurve3([bit, bit.clone().lerp(neck, 0.5).add(V(0, -0.03, 0)), neck, end], false, 'centripetal');
            let from = bit;
            for (let i = 1; i <= REIN_STEPS; i++) {
                const to = curve.getPoint(i / REIN_STEPS);
                from.toArray(arr, k);
                to.toArray(arr, k + 3);
                k += 6;
                from = to;
            }
        }
        this.reins.geometry.attributes.position.needsUpdate = true;
    }

    dispose() {
        this.root.removeFromParent();
        this.reins.removeFromParent();
        this.reins.geometry.dispose();
        this.mixer.stopAllAction();
        this.root.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.dispose(); });
    }
}

// ---------------------------------------------------------------------------
export class Rider {
    constructor(fighter, horse) {
        this.f = fighter;
        this.horse = horse;
        this.state = 'RIDE';     // RIDE | STAND | TELL | CHARGE | WHEEL | SHY
        this.t = 0;              // seconds in this state
        this.rest = 0.5;         // ...until he may charge again
        this.goal = V();
        this.raise = 1;          // the mace: 0 carried at his side, 1 up over his shoulder
        this.hurry = 1;
        this.tilt = 0;
        this.line = null;
        this.lit = false;
        this.hit = false;
        this.way = 0;
        this.blowSerial = -1;
        // What the mouse picks, and what the hero walks up to.
        this.mark = { isRider: true, pos: V(), bodyRadius: 0.9, isHittable: () => fighter.mount === this };

        fighter.mount = this;
        fighter.state = 'MOUNTED';
        fighter.stateTimer = 0;
        fighter.vel.set(0, 0, 0);
        fighter.playAnim('PoseVanguard', true, 1, 0);
        if (fighter.contactShadow) fighter.contactShadow.visible = false;
        this.footHeight = fighter.barHeight;
        const hand = fighter.kickBones.righthand;
        const mace = hand && hand.children.find((o) => !o.isBone && o.children.length);
        this.maceHead = mace ? new THREE.Object3D() : null;
        if (mace) {
            this.maceHead.position.y = 0.6;
            mace.add(this.maceHead);
        }
    }

    go(state) {
        this.state = state;
        this.t = 0;
    }

    /** How he sits: called by Fighter3D for the state MOUNTED. +X is his left, +Z ahead. */
    pose(b, rootQ, f) {
        const fast = this.hurry;
        const keepUp = Math.max(-0.1, this.tilt * 0.85);       // he stays near upright while the horse goes up
        const lean = 0.18 + 0.16 * fast + keepUp;
        _body.copy(rootQ).multiply(_q.setFromAxisAngle(AXIS_X, keepUp));
        _half.copy(rootQ).multiply(_q.setFromAxisAngle(AXIS_X, keepUp * 0.62));
        const aim = (bone, child, x, y, z, frame = rootQ) => f._aimBone(b[bone], b[child], _v.set(x, y, z).normalize(), frame, 1);
        f._pitchBone(b.spine, lean * 0.6, rootQ);
        f._pitchBone(b.spine1 || b.spine2, lean * 0.4, rootQ);
        for (const [s, side] of [[-1, 'right'], [1, 'left']]) {
            aim(`${side}upleg`, `${side}leg`, 0.6 * s, -0.48, 0.64);
            aim(`${side}leg`, `${side}foot`, -0.06 * s, -0.96, -0.26);
        }
        aim('leftarm', 'leftforearm', 0.28, -0.72, 0.5, _half);
        aim('leftforearm', 'lefthand', -0.4, -0.02, 0.92, _half);
        const mix = (a, c) => a + (c - a) * this.raise;
        aim('rightarm', 'rightforearm', mix(-0.42, -0.66), mix(-0.86, 0.6), mix(0.1, 0.3), _body);
        aim('rightforearm', 'righthand', mix(-0.1, -0.06), mix(-0.1, 0.88), mix(1, 0.46), _body);
        if (this.maceHead) this.pointMace(f, b, _v.set(-0.12, mix(0.9, 0.86), mix(0.42, -0.5)).applyQuaternion(_body).normalize().clone());
        f._pitchBone(b.head, -(0.18 + 0.16 * fast) * 0.8 - 0.22, rootQ);
    }

    /** Roll the forearm until the mace points the right way; the wrist does the rest, as far as a wrist goes. */
    pointMace(f, b, dir) {
        const hand = b.righthand.getWorldPosition(V());
        const axis = hand.clone().sub(b.rightforearm.getWorldPosition(_v2)).normalize();
        const flat = (v) => v.addScaledVector(axis, -v.dot(axis)).normalize();
        const now = flat(this.maceHead.getWorldPosition(V()).sub(hand));
        const want = flat(dir.clone());
        const roll = Math.atan2(_v2.crossVectors(now, want).dot(axis), now.dot(want));
        const parent = b.rightforearm.parent.getWorldQuaternion(new THREE.Quaternion());
        b.rightforearm.quaternion.premultiply(parent.clone().invert().multiply(_q.setFromAxisAngle(axis, roll)).multiply(parent));
        const held = this.maceHead.getWorldPosition(V()).sub(b.righthand.getWorldPosition(_v2)).normalize();
        const off = held.angleTo(dir);
        f._aimWorld(b.righthand, this.maceHead, off < 0.6 ? dir : held.lerp(dir, 0.6 / off), 1);
    }

    /** Put him in the saddle where the horse is now. */
    seat() {
        const f = this.f;
        const h = this.horse;
        h.root.updateMatrixWorld(true);
        const at = h.node.Saddle.getWorldPosition(V());
        const q = h.node.Saddle.getWorldQuaternion(new THREE.Quaternion());
        this.tilt = Math.asin(clamp(_v.set(0, 0, 1).applyQuaternion(q).y, -1, 1));
        f.root.updateMatrixWorld(true);
        const hips = f.root.worldToLocal(f.kickBones.hips.getWorldPosition(V()));
        f.root.quaternion.copy(q);
        f.root.position.copy(at).add(_v.set(0, 0.1, 0).sub(hips).applyQuaternion(q));
        f.root.updateMatrixWorld(true);
        f.pos.set(h.pos.x, 0, h.pos.z);
        f.facingRight = Math.sin(h.yaw) >= 0;
        this.mark.pos.set(h.pos.x, 0.5, h.pos.z);
    }
}

// ---------------------------------------------------------------------------
export class Cavalry {
    constructor(game) {
        this.game = game;
        this.riders = [];
        this.loose = [];       // horses that have lost their riders and are on their way out
        this.gltf = null;
        this.toldAt = -9;
        this.time = 0;
    }

    /** A horse to have its shaders and textures made ready with the chapter. */
    async warmUpRoots() {
        this.gltf = await preloadCavalry();
        return [new Horse(this.gltf).root];
    }

    get numbers() {
        return RIDE[this.game.difficulty.id] || RIDE.warrior;
    }

    /** One of them is at the hero now, or about to be. */
    get charging() {
        return this.riders.some((r) => r.state === 'TELL' || r.state === 'CHARGE');
    }

    /** Set a newly made enemy on a horse where he stands, off the screen, and send him in at a gallop. */
    async mount(fighter) {
        this.gltf = this.gltf || await preloadCavalry();
        const g = this.game;
        const horse = new Horse(this.gltf);
        const right = fighter.pos.x > g.player.pos.x;
        horse.pos.set(fighter.pos.x + (right ? 2.5 : -2.5), 0, fighter.pos.z);
        horse.yaw = right ? -PI / 2 : PI / 2;
        horse.v = 9;
        g.playGroup.add(horse.root, horse.reins);
        const r = new Rider(fighter, horse);
        fighter.barHeight = 3.1;
        this.riders.push(r);
        this.sendOff(r);
        horse.update(0);
        r.seat();
        g.sound.at(right ? 0.7 : -0.7).playHorse();
        g.hintOnce('rider', 'A rider. Jump and strike to knock him off his horse.', 6);
    }

    clear() {
        for (const r of this.riders) {
            r.f.mount = null;
            r.horse.dispose();
        }
        for (const l of this.loose) l.horse.dispose();
        this.riders = [];
        this.loose = [];
    }

    // =====================================================================
    // What the hero does to them
    // =====================================================================
    /**
     * A melee blow of the hero's.
     * @param {boolean} jumped whether it was struck from a jump: only that reaches the man
     * @returns {boolean} whether it took somebody out of the saddle
     */
    strike(reachX, reachZ, allAround, jumped, damage) {
        const g = this.game;
        const p = g.player;
        // From a jump he meets the horse as it comes on, so the blow may be a little early.
        if (jumped) reachX += 0.7;
        for (const r of [...this.riders]) {
            const dx = r.horse.pos.x - p.pos.x;
            const ahead = p.facingRight ? dx : -dx;
            if (Math.abs(dx) > reachX || (!allAround && ahead < -0.65) || Math.abs(r.horse.pos.z - p.pos.z) > reachZ + 0.2) continue;
            if (jumped && p.airY >= STRIKE_HEIGHT) {
                this.unhorse(r, dx >= 0 ? 1 : -1, damage);
                return true;
            }
            if (r.blowSerial === g.attackSerial) continue;
            r.blowSerial = g.attackSerial;
            this.turnAside(r);
        }
        return false;
    }

    /** A blow from the ground: it does no harm, but a horse that is not yet running takes fright at it. */
    turnAside(r) {
        const g = this.game;
        if (this.time - this.toldAt > 0.5) {
            this.toldAt = this.time;
            g.pop(r.f.pos, 'Jump!', 'note', 3.0);
            g.sound.at(g.panAt(r.horse.pos.x)).playShieldBlock();
            g.vfx.spawnHitBurst(V(r.horse.pos.x, 1.4, r.horse.pos.z + 0.4), 0xb8a890, false);
        }
        if (r.state === 'STAND' || r.state === 'TELL') this.shy(r);
    }

    shy(r) {
        const g = this.game;
        this.dropLine(r);
        r.go('SHY');
        r.horse.rear(0.95);
        r.rest = Math.max(r.rest, 0.8);
        g.sound.at(g.panAt(r.horse.pos.x)).playHorse();
    }

    /** The hero's power is in the air: every horse shies from it. */
    startle() {
        for (const r of this.riders) if (r.state !== 'SHY') this.shy(r);
    }

    /** Out of the saddle. The fall never kills him: he gets up and fights on foot. */
    unhorse(r, dir, damage) {
        const g = this.game;
        const f = r.f;
        const at = V(r.horse.pos.x, 2.2, r.horse.pos.z);
        this.setDown(r);
        damage = Math.min(Math.round(damage), Math.max(0, f.hp - 1));
        f.consecutiveLightHits = 99;
        f.invulnTimer = 0;
        f.takeHit(damage, dir, true);
        // Over the side nearer the camera, unless there is no road left there.
        const side = at.z > 1.9 ? -1 : 1;
        f.pos.set(at.x, 1.0, at.z + side * 0.3);
        f.onGround = false;
        f.vel.set(dir * 2.6, 4.2, side * 5);
        f.root.position.copy(f.pos);
        g.vfx.spawnHitBurst(at, 0xff9430, true);
        g.sound.at(g.panAt(at.x)).playHit(true);
        g.sound.at(g.panAt(at.x)).playHorse();
        g.pop(f.pos, `-${damage}`, 'heavy', 1.4);
        g.pop(f.pos, 'Unhorsed', 'valor', 2.3);
        g.score += 300;
        g.addCombo();
        g.addValor(10);
        g.hitStopTimer = 0.1;
        g.addCameraShake(0.28, 0.22);
        const p = g.player;
        p.invulnTimer = Math.max(p.invulnTimer, 0.5);      // he comes down among the hooves
    }

    /** The man is off, on his own feet; the horse is nobody's and runs for it. */
    setDown(r) {
        const g = this.game;
        const f = r.f;
        const h = r.horse;
        this.dropLine(r);
        this.riders.splice(this.riders.indexOf(r), 1);
        f.mount = null;
        if (f.state === 'MOUNTED') f.state = 'IDLE';
        if (r.maceHead) r.maceHead.removeFromParent();
        f.barHeight = r.footHeight;
        if (f.contactShadow) f.contactShadow.visible = true;
        f.root.rotation.set(0, 0, 0);
        f.setPosition(h.pos.x, 0, h.pos.z);
        f.setFacingInstant(g.player.pos.x >= h.pos.x);
        if (f.brain) f.brain.state = 'CIRCLE';
        const fast = h.v > 5;
        const way = fast ? Math.sign(Math.sin(h.yaw)) || 1 : h.pos.x >= g.player.pos.x ? 1 : -1;
        if (!fast) h.rear(0.9);
        this.loose.push({ horse: h, way, t: 0, turn: this.room(h) });
    }

    /** An archer in the air: where to send the arrow to meet the nearest rider ahead, or null. */
    arrowMark(from, dirX, speed) {
        let best = null;
        for (const r of this.riders) {
            const h = r.horse;
            const gap = (h.pos.x - from.x) * dirX;
            if (gap < 0.6 || gap > 12 || (best && best.gap < gap)) continue;
            const t = gap / Math.max(6, speed - Math.sin(h.yaw) * h.v * dirX);
            best = { gap, at: V(h.pos.x + Math.sin(h.yaw) * h.v * t, 2.3, h.pos.z + Math.cos(h.yaw) * h.v * t) };
        }
        return best && (best.at.x - from.x) * dirX > 0.3 ? best.at : null;
    }

    checkArrows() {
        for (const pr of this.game.vfx.heroProjectiles) {
            if (pr.life <= 0) continue;
            for (const r of [...this.riders]) {
                const { ahead, aside } = r.horse.where(pr.pos);
                if (Math.abs(aside) > 0.75 || ahead < -1.3 || ahead > 1.5 || pr.pos.y > 3.5) continue;
                if (pr.jumped) {
                    if (Math.abs(ahead) > 0.9 || pr.pos.y < 1.2) continue;
                    pr.life = 0;
                    this.unhorse(r, pr.vx >= 0 ? 1 : -1, pr.damage);
                } else if (pr.pos.y < 2.6) {
                    pr.life = 0;
                    this.turnAside(r);
                }
                break;
            }
        }
    }

    // =====================================================================
    // What they do
    // =====================================================================
    dropLine(r) {
        if (r.line) this.game.vfx.dropTell(r.line);
        r.line = null;
    }

    /** Which way round a horse has the road to turn: toward whichever side of it there is more of. */
    room(h) {
        const open = h.pos.z > 0 ? -1 : 1;
        return -(Math.sign(Math.sin(h.yaw)) || 1) * open;
    }

    /** Pick the place to charge from next, on the side he is on if the screen has room there, and ride to it. */
    sendOff(r) {
        const g = this.game;
        const p = g.player;
        const h = r.horse;
        const reach = (side) => (side > 0 ? g.camX + VIEW - p.pos.x : p.pos.x - (g.camX - VIEW));
        let side = h.pos.x >= p.pos.x ? 1 : -1;
        if (reach(side) < 5 && reach(-side) > reach(side)) side = -side;
        r.goal.set(p.pos.x + side * Math.min(STANDOFF, reach(side)), 0, clamp(p.pos.z, -1.8, 1.8));
        r.go('RIDE');
    }

    mayCharge() {
        const g = this.game;
        const p = g.player;
        return !this.charging && g.mode === 'PLAYING' && g.magicFreezeTimer <= 0 && p.isHittable() && p.state !== 'HELD' && p.state !== 'HIT'
            && g.director.sincePlayerHurt > 1.2;
    }

    step(r, dt) {
        const g = this.game;
        const p = g.player;
        const h = r.horse;
        const n = this.numbers;
        const toHero = Math.atan2(p.pos.x - h.pos.x, p.pos.z - h.pos.z);
        const gap = Math.hypot(p.pos.x - h.pos.x, p.pos.z - h.pos.z);
        const off = Math.abs(wrap(toHero - h.yaw));
        r.t += dt;
        if (r.rest > 0 && r.state !== 'TELL' && r.state !== 'CHARGE') r.rest -= dt;
        switch (r.state) {
            case 'RIDE': {
                let tx = r.goal.x;
                let tz = r.goal.z;
                if ((p.pos.x - h.pos.x) * (p.pos.x - tx) < 0 && Math.abs(p.pos.x - h.pos.x) > 0.3) tz = p.pos.z > 0 ? -2.3 : 2.3;      // round him, not over him
                const dx = tx - h.pos.x;
                const dist = Math.hypot(dx, tz - h.pos.z);
                const left = h.steer(dt, Math.atan2(dx, tz - h.pos.z), TURN);
                h.haste(dt, Math.max(2.2, Math.min(9, dist * 1.9) * Math.max(0.3, Math.cos(left))));
                if (Math.abs(dx) < 1.2 || r.t > 5) r.go('WHEEL');
                break;
            }
            case 'WHEEL':        // slows, and comes round to face the hero
                h.haste(dt, off > 0.5 ? 3.4 : 0);
                if (h.v < 5) h.steer(dt, toHero, TURN, r.way ||= this.room(h));
                if ((off < 0.3 && h.v < 0.3) || r.t > 4) {
                    r.way = 0;
                    r.go('STAND');
                }
                break;
            case 'STAND': {
                h.haste(dt, 0, 12, 20);
                if (off > 0.12) h.steer(dt, toHero, 1.9);
                const seen = Math.abs(h.pos.x - g.camX) < VIEW + 1;
                if (!seen || gap > 10 || (gap < 2.4 && off > 0.8)) {
                    if (p.isAlive() && r.t > 0.4) this.sendOff(r);
                } else if ((r.rest <= 0 || (gap < 4.5 && r.t > 0.5)) && off < 0.25 && this.mayCharge()) {
                    h.rear(n.rear);
                    r.lit = false;
                    r.go('TELL');
                    g.sound.at(g.panAt(h.pos.x)).playHorse();
                }
                break;
            }
            case 'TELL':
                h.v = 0;
                if (!r.lit) {
                    h.steer(dt, toHero, 1.9);
                    if (r.t >= n.rear - n.tell) {
                        // From here on the line is fixed: whoever steps off it is safe.
                        r.lit = true;
                        r.line = g.vfx.spawnStripTell(V(h.pos.x, 0, h.pos.z), PI / 2 - h.yaw, gap + 4.5, HALF_WIDTH * 2, n.tell + 0.25, 0xc81e08);
                        // Painted on, not shone on: light does not show on sunlit sand.
                        for (const m of r.line.children) {
                            m.material.alphaMap = m.material.map;
                            m.material.map = null;
                            m.material.blending = THREE.NormalBlending;
                        }
                        g.sound.playUi(250);
                    }
                }
                if (r.t >= n.rear) {
                    r.hit = false;
                    r.line = null;
                    h.rearing = 0;
                    r.go('CHARGE');
                }
                break;
            case 'CHARGE': {
                h.haste(dt, n.speed, 34);
                const { ahead } = h.where(p.pos);
                this.trample(r);
                if (r.state === 'CHARGE' && (ahead < -2.2 || r.t > 2)) {
                    r.rest = n.rest;
                    r.way = 0;
                    r.go('WHEEL');
                }
                break;
            }
            case 'SHY':
                h.haste(dt, 0, 12, 45);
                if (h.rearing <= 0) this.sendOff(r);
                break;
            default:
        }
        const up = r.state === 'TELL' || r.state === 'CHARGE' ? 1 : 0;
        r.raise += (up - r.raise) * Math.min(1, dt * 7);
        r.hurry += (Math.min(1, h.v / 8) - r.hurry) * Math.min(1, dt * 4);
    }

    trample(r) {
        const g = this.game;
        const p = g.player;
        const h = r.horse;
        if (r.hit || !p.isHittable() || p.airY >= this.numbers.clear) return;
        const { ahead, aside } = h.where(p.pos);
        if (ahead > FRONT || ahead < BACK || Math.abs(aside) > HALF_WIDTH) return;
        r.hit = true;
        const dir = Math.sin(h.yaw) >= 0 ? 1 : -1;
        const halted = p.canBlockFromDirection(dir) && p.isParryWindow();
        g.applyDamageToPlayer((r.f.trample || 14) * g.difficulty.enemyDamage, dir, true);
        if (halted) {
            // A shield thrown up in its face at the last moment: the horse will not go through it.
            h.v = Math.min(h.v, 3);
            this.shy(r);
            return;
        }
        // Thrown clear of the hooves, to whichever side he was on.
        const side = p.pos.z > 2 ? -1 : p.pos.z < -2 ? 1 : Math.sign(p.pos.z - h.pos.z) || 1;
        p.vel.z = side * 6;
    }

    /** Where a soldier in the way of a charge should go to be out of it, or null if he is in nobody's way. */
    wayOut(e) {
        for (const r of this.riders) {
            if ((r.state !== 'TELL' || !r.lit) && r.state !== 'CHARGE') continue;
            const { ahead, aside } = r.horse.where(e.pos);
            if (ahead < -0.5 || ahead > 12 || Math.abs(aside) > 1.35) continue;
            const z = r.horse.pos.z + Math.cos(r.horse.yaw) * ahead;      // the line, where he stands
            let side = e.pos.z >= z ? 1 : -1;
            if (Math.abs(z + side * 2) > ROAD_MAX_Z) side = -side;
            return { x: e.pos.x, z: z + side * 2 };
        }
        return null;
    }

    /** Nobody walks through a horse. One that is charging shoulders the Horde's own men aside, unhurt. */
    pushBodies(h, charging) {
        const g = this.game;
        const push = (e) => {
            if (e.pos.y > 1.2) return;
            const { ahead, aside } = h.where(e.pos);
            const min = BODY + 0.35;
            if (ahead > FRONT + 0.5 || ahead < BACK - 0.5 || Math.abs(aside) >= min) return;
            const side = Math.sign(aside) || 1;
            const out = (min - Math.abs(aside)) * 0.5 * side;
            e.pos.x += Math.cos(h.yaw) * out;
            e.pos.z = clamp(e.pos.z - Math.sin(h.yaw) * out, ROAD_MIN_Z, ROAD_MAX_Z);
            e.root.position.copy(e.pos);
        };
        const p = g.player;
        if (!charging && p && p.isSolid() && p.state !== 'DASH' && p.state !== 'HELD') push(p);
        for (const e of g.enemies) if (e.isSolid()) push(e);
    }

    hooves(h) {
        const g = this.game;
        if (Math.abs(h.pos.x - g.camX) > 14) return;
        g.sound.at(g.panAt(h.pos.x)).playHooves();
        const s = Math.sin(h.yaw);
        const c = Math.cos(h.yaw);
        const n = h.v > 6 ? 3 : 1;
        for (let i = 0; i < n; i++) {
            const back = 0.4 + i * 0.55;
            g.vfx.glowPuff(V(h.pos.x - s * back, 0.22 + Math.random() * 0.15, h.pos.z - c * back + 0.15), {
                color: 0xfff0d8, size: 1.3 + Math.random() * 0.6, grow: 1.3, life: 0.7 + i * 0.15, rise: 0.6, opacity: 0.85, additive: false,
            });
        }
    }

    /** @param {boolean} live the fight is on */
    update(dt, live) {
        if (!this.riders.length && !this.loose.length) return;
        const g = this.game;
        this.time += dt;
        for (const r of [...this.riders]) {
            // Somebody else has put an end to his riding.
            if (r.f.state !== 'MOUNTED' || r.f.removed) {
                this.setDown(r);
                continue;
            }
            if (live) this.step(r, dt);
            else r.horse.haste(dt, 0);
        }
        if (live) this.checkArrows();
        for (const r of this.riders) {
            if (r.horse.update(dt)) this.hooves(r.horse);
            this.pushBodies(r.horse, r.state === 'CHARGE');
            r.seat();
            r.horse.drawReins(r.f.leftFingerBone || r.f.kickBones.lefthand);
        }
        for (let i = this.loose.length - 1; i >= 0; i--) {
            const l = this.loose[i];
            const h = l.horse;
            l.t += dt;
            if (h.rearing <= 0) {
                const left = h.steer(dt, l.way * PI / 2, TURN, l.turn);
                h.haste(dt, left > 0.6 ? 4 : 11.5, 12, 10);
            } else if (h.v > 0) h.haste(dt, 0, 12, 30);
            if (h.update(dt)) this.hooves(h);
            this.pushBodies(h, h.v > 6);
            h.root.updateMatrixWorld(true);
            h.drawReins(null);
            if (Math.abs(h.pos.x - g.camX) > 15 || l.t > 9) {
                h.dispose();
                this.loose.splice(i, 1);
            }
        }
    }
}
