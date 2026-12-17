import * as THREE from 'three';
import { arcPath, crackPath, spinPath } from './lash.js';

/**
 * A man with a whip in his right hand.
 *
 * Every fighting clip in the game is two-handed sword work, so his arms are posed here on top of it: the
 * legs and the sway of the body stay recorded motion, the arms, the turn of the shoulders and the whip's
 * handle are his own. Each stroke also lays down the path the lash follows, timed so that the cord crosses
 * the front while the blow is live.
 *
 * Headings are angles about the upright axis in his own space: 0 straight ahead of his chest, positive
 * toward his left. He stands turned a little to the camera, so his enemy is at +-FRONT, not at 0.
 */

const FRONT = 0.39;
// The states in which his arms are his own. In the others (struck, down, dead) the clip has them.
const FREE = new Set(['IDLE', 'WALK', 'RUN', 'GUARD', 'WINDUP', 'ATTACK_1', 'ATTACK_2', 'ATTACK_3', 'RECOVER', 'EVADE', 'JUMP', 'LEAP', 'ROAR', 'CHEER', 'SPECIAL']);
const LIVE_FROM = { ATTACK_1: 0.26, ATTACK_2: 0.28, ATTACK_3: 0.34 };       // when a blow goes live, in seconds before its end (fighter.js)

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const lerp = (a, b, t) => a + (b - a) * t;

/** A direction from a heading and how far it rises. */
const heading = (out, a, rise) => out.set(Math.sin(a), rise, Math.cos(a)).normalize();

const JOINTS = ['arm', 'fore', 'grip', 'offArm', 'offFore'];

export class WhipHand {
    constructor(lash) {
        this.lash = lash;
        this.k = 0;                    // how much of the pose is his own
        this.state = '';
        this.timer = 0;
        this.age = 0;                  // seconds in the state he is in
        this.first = 'fore';           // the stroke a wind-up leads to
        this.stroke = null;            // the stroke being thrown: { kind, dur, at }
        this.hold = null;              // how he holds himself in a move of his own (bossMoves.js): one of the kinds in think()
        this.now = {};
        this.want = { turn: 0, lean: 0 };
        for (const j of JOINTS) {
            this.now[j] = new THREE.Vector3(0, -1, 0);
            this.want[j] = new THREE.Vector3(0, -1, 0);
        }
        this.now.turn = this.now.lean = 0;
        this.fresh = true;
        this.rate = 14;
    }

    /** Keep up with what he is doing. @returns {boolean} whether he is to be posed this frame */
    step(dt, f) {
        const free = FREE.has(f.state);
        this.k = clamp(this.k + (free ? dt / 0.14 : -dt / 0.07), 0, 1);
        if (f.state !== this.state || f.stateTimer > this.timer + 0.04) this.enter(f);
        this.timer = f.stateTimer;
        this.age += dt;
        this.dt = dt;
        if (this.k <= 0) this.fresh = true;
        return this.k > 0;
    }

    enter(f) {
        this.state = f.state;
        this.age = 0;
        const casting = f.state === 'ATTACK_1' && f.currentAnimName === 'Magic';
        this.stroke = null;
        if (f.state === 'SPECIAL') return;             // bossMoves.js says what happens, and when
        this.hold = null;
        if (f.state === 'WINDUP') {
            this.first = f.pendingHeavy ? 'over' : 'fore';
            this.drawBack(f, this.first, f.stateTimer);
        }
        else if (casting || f.state === 'ROAR') this.whirl(f, casting ? 0.5 : Math.max(0.3, f.stateTimer - 0.15));
        else if (f.state === 'GUARD') this.wheel(f, Math.max(0.2, f.stateTimer));
        else if (LIVE_FROM[f.state]) {
            const meet = Math.max(0.1, f.stateTimer - LIVE_FROM[f.state] + 0.05);        // when the lash should get to the hero
            this.strike(f, f.state === 'ATTACK_1' ? this.first : f.state === 'ATTACK_2' ? 'back' : 'over', meet);
        }
    }

    /** The lash is thrown out behind him before the blow: the longer the wind-up, the slower it goes. */
    drawBack(f, kind, time) {
        const big = f.gearScale;
        const ahead = f.facingRight ? 0 : Math.PI;
        const floorY = f.floorY || 0;
        const dur = Math.max(0.14, time * 0.75);
        if (kind === 'over') {
            const to = new THREE.Vector3(f.pos.x - (f.facingRight ? 1 : -1) * 2.5 * big, floorY + 1.5 * big, f.pos.z - 0.5);
            this.lash.rope.follow(crackPath(to, { dur, hold: time - dur + 0.02, fade: 0.2, reach: 2.9 * big, loop: 0.45 * big }));
        } else {
            const back = kind === 'back' ? -1 : 1;
            this.lash.rope.follow(arcPath(f.pos, {
                from: ahead + back * 0.5, to: ahead + back * 2.35, reach: 2.6 * big, dur, hold: time - dur + 0.02, fade: 0.2,
                height: 1.1 * big, tipHeight: 0.16, lag: 0.7, floorY, ease: 0.5,
            }));
        }
    }

    /** Throw a stroke that meets whoever is in front of him `meet` seconds from now. */
    strike(f, kind, meet, { reach = 2.5 * f.gearScale, height = null, tip = null, aim = null, hold = 0.06 } = {}) {
        const rope = this.lash.rope;
        const big = f.gearScale;
        const ahead = f.facingRight ? 0 : Math.PI;
        const floorY = f.floorY || 0;
        let dur;
        if (kind === 'over') {
            dur = meet + 0.02;
            const to = aim || new THREE.Vector3(f.pos.x + (f.facingRight ? 1 : -1) * (reach + 0.25), floorY + 0.5 * big, f.pos.z + 0.02);
            rope.follow(crackPath(to, { dur, hold: hold + 0.06, fade: 0.32, reach: reach + 0.7, loop: 0.5 * big }));
        } else {
            const fore = kind === 'fore';
            dur = meet / 0.68;
            rope.follow(arcPath(f.pos, {
                from: ahead + (fore ? 1.9 : -1.7), to: ahead + (fore ? -1.25 : 1.35), reach, dur, hold, fade: 0.34,
                height: height ?? 1.25 * big, tipHeight: tip ?? 0.98 * big, lag: 0.85, floorY,
            }));
        }
        this.stroke = { kind, dur, at: this.age };
    }

    /** The lash goes round over his head. */
    whirl(f, dur, turns = 1.7) {
        this.lash.rope.follow(spinPath({ turns, reach: 1.75 * f.gearScale, lift: 0.28, lag: 1.7, dur, fade: 0.45, from: f.facingRight ? 2 : 1.1, way: f.facingRight ? -1 : 1 }));
        this.stroke = { kind: 'whirl', dur, at: this.age };
    }

    /** The lash spins before him as a wheel of fire: that is how he turns blows aside. */
    wheel(f, dur) {
        this.lash.rope.follow(spinPath({ turns: 2.6, reach: 1.02 * f.gearScale, lag: 2.4, dur, fade: 0.3, wheel: true, ahead: f.facingRight ? 1 : -1, ease: 0.3 }));
        this.stroke = { kind: 'wheel', dur, at: this.age };
    }

    /** How he holds himself this moment: fills `want`, and says how quickly he gets there. */
    think(f) {
        const w = this.want;
        const front = f.facingRight ? FRONT : -FRONT;
        const moving = Math.min(1, Math.hypot(f.vel.x, f.vel.z) / 5);
        const t = performance.now() * 0.001;
        // Carrying it: the handle held low and ahead at his side, the lash trailing; the other hand open and ready.
        const breath = Math.sin(t * 1.7) * 0.025;
        w.arm.set(-0.42, -0.86 + breath, 0.02 - 0.3 * moving);
        w.fore.set(-0.3 + 0.1 * moving, -0.34 + breath * 2 - 0.1 * moving, 0.9);
        w.grip.set(-0.3, 0.18, 0.93);
        w.offArm.set(0.52, -0.82, -0.12 + 0.3 * moving);
        w.offFore.set(0.3, -0.6 + breath * 2, 0.72);
        w.turn = -0.1;
        w.lean = -0.36 + 0.24 * moving;             // the clip stoops over a sword; he stands up straight
        this.rate = 13;

        const st = this.stroke;
        const u = st ? clamp((this.age - st.at) / st.dur, 0, 1) : 0;
        const kind = f.state === 'WINDUP' ? (this.first === 'over' ? 'overBack' : 'foreBack') : st ? st.kind : f.state === 'SPECIAL' ? this.hold : null;
        if (!kind) return;
        this.rate = 34;
        switch (kind) {
            case 'foreBack': this.atFore(front, 0); this.rate = 12; break;
            case 'backBack': this.atBack(front, 0); this.rate = 12; break;
            case 'overBack': this.atOver(front, 0); this.rate = 12; break;
            case 'fore': this.atFore(front, smooth(u)); break;
            case 'back': this.atBack(front, smooth(u)); break;
            case 'over': this.atOver(front, smooth((u - 0.1) / 0.75)); break;
            case 'lowBack':
                // Crouched and turned away, the lash drawn out behind him along the ground.
                w.arm.set(-0.8, -0.42, -0.45);
                w.fore.set(-0.62, -0.4, -0.68);
                w.grip.set(-0.6, -0.3, -0.75);
                heading(w.offArm, front + 0.3, -0.1);
                heading(w.offFore, front + 0.05, 0.12);
                w.turn = -0.55;
                w.lean = 0.16;
                this.rate = 12;
                break;
            case 'lowOut':
                // The whole man turns, the arm held out from him.
                w.arm.set(-0.96, -0.2, 0.2);
                w.fore.set(-0.95, -0.24, 0.22);
                w.grip.set(-0.94, -0.2, 0.28);
                w.offArm.set(0.78, -0.45, -0.3);
                w.offFore.set(0.5, -0.3, 0.6);
                w.turn = 0.1;
                w.lean = 0.12;
                this.rate = 26;
                break;
            case 'whirl': {
                // The hand goes round a small circle over his head; the other arm is flung out to the field.
                const a = (f.facingRight ? -1 : 1) * this.age * 1.7 * Math.PI * 2;
                w.arm.set(-0.46 + 0.07 * Math.cos(a), 0.88, 0.1 + 0.07 * Math.sin(a));
                w.fore.set(0.06 + 0.2 * Math.cos(a), 1, 0.1 + 0.2 * Math.sin(a));
                w.grip.set(0.45 * Math.cos(a), 0.9, 0.45 * Math.sin(a));
                heading(w.offArm, front + 0.5, 0.02);
                heading(w.offFore, front + 0.2, 0.14);
                w.turn = 0.12;
                w.lean = -0.2;
                this.rate = 18;
                break;
            }
            case 'wheel': {
                heading(w.arm, front - 0.35, -0.22);
                heading(w.fore, front + 0.05, 0.05);
                heading(w.grip, front, 0.1);
                w.offArm.set(0.6, -0.6, -0.3);
                w.offFore.set(0.35, -0.2, 0.85);
                w.turn = 0.3;
                w.lean = 0.02;
                this.rate = 22;
                break;
            }
            default: break;
        }
    }

    /** Forehand, from his right across the front: s 0 wound back, 1 gone by. */
    atFore(front, s) {
        const w = this.want;
        heading(w.arm, front - 1.55 + 2.15 * s, 0.3 - 0.42 * s);
        heading(w.fore, front - 1.95 + 3.1 * s, 0.62 - 0.7 * Math.min(1, s * 1.5));
        heading(w.grip, front - 2.3 + 3.9 * Math.pow(s, 1.25), 0.7 - 0.75 * Math.min(1, s * 1.5));
        heading(w.offArm, front + 0.35 + 0.9 * s, -0.2 - 0.5 * s);
        heading(w.offFore, front + 0.1 + 0.6 * s, 0.1 - 0.3 * s);
        w.turn = -0.5 + 0.95 * s;
        w.lean = -0.06 + 0.16 * s;
    }

    /** Backhand, from over his left shoulder out to the right. */
    atBack(front, s) {
        const w = this.want;
        heading(w.arm, front + 0.6 - 2.0 * s, 0.02 + 0.1 * s);
        heading(w.fore, front + 1.75 - 3.1 * s, 0.22 - 0.12 * s);
        heading(w.grip, front + 2.3 - 3.9 * Math.pow(s, 1.25), 0.3 - 0.2 * s);
        heading(w.offArm, front + 1.2, -0.75);
        heading(w.offFore, front + 0.5 + 0.9 * s, -0.35);
        w.turn = 0.5 - 1.05 * s;
        w.lean = 0.06;
    }

    /** Overhand: back over the shoulder, then down and out along the aim. */
    atOver(front, s) {
        const w = this.want;
        const k = Math.min(1, s * 1.5);
        const down = Math.max(0, s * 1.5 - 1) * 2;
        const h = front - 0.12;
        w.arm.set(lerp(-0.5, Math.sin(h), k), lerp(0.8, 0.3 - 0.5 * down, k), lerp(-0.22, Math.cos(h), k)).normalize();
        w.fore.set(lerp(0.05, Math.sin(h), k), lerp(0.42, 0.1 - 0.38 * down, k), lerp(-0.92, Math.cos(h), k)).normalize();
        w.grip.set(lerp(0.0, Math.sin(h), k), lerp(0.1, 0.0 - 0.25 * down, k), lerp(-1, Math.cos(h), k)).normalize();
        heading(w.offArm, front + 0.25 + 0.95 * s, 0.12 - 0.8 * s);
        heading(w.offFore, front + 0.05 + 0.5 * s, 0.22 - 0.6 * s);
        w.turn = -0.3 + 0.5 * s;
        w.lean = -0.24 + 0.5 * s;
    }

    /** Set his bones. `b` are the fighter's named bones, `rootQ` how he is turned in the world. */
    pose(b, rootQ, f) {
        this.think(f);
        const n = this.now;
        const w = this.want;
        const q = this.fresh ? 1 : 1 - Math.exp(-this.rate * this.dt);
        this.fresh = false;
        for (const j of JOINTS) {
            // Turned along the shortest way round, not straight through the shoulder.
            const a = n[j].angleTo(w[j].normalize());
            if (a > 2.6) n[j].y += 0.4;
            n[j].lerp(w[j], q).normalize();
        }
        n.turn += (w.turn - n.turn) * q;
        n.lean += (w.lean - n.lean) * q;
        const k = smooth(this.k);
        f._pitchBone(b.spine, n.lean * 0.5 * k, rootQ);
        f._pitchBone(b.spine1, n.lean * 0.5 * k, rootQ);
        f._yawBone(b.spine, n.turn * 0.4 * k, rootQ);
        f._yawBone(b.spine1, n.turn * 0.35 * k, rootQ);
        f._yawBone(b.spine2, n.turn * 0.25 * k, rootQ);
        f._yawBone(b.head, -n.turn * 0.75 * k, rootQ);          // his eyes stay on his man
        f._aimBone(b.rightarm, b.rightforearm, n.arm, rootQ, k);
        f._aimBone(b.rightforearm, b.righthand, n.fore, rootQ, k);
        f._aimBone(b.leftarm, b.leftforearm, n.offArm, rootQ, k);
        f._aimBone(b.leftforearm, b.lefthand, n.offFore, rootQ, k);
        f.bladeAim.copy(n.grip);
        f.bladeFlat.set(0, 0, 0);
        f.bladeAimBlend = k;
    }
}
