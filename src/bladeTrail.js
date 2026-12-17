import * as THREE from 'three';
import { fireClock } from './fireFx.js';

/**
 * The streak a heavy weapon leaves in the air.
 *
 * A sheet is drawn between where the head is now and where it has been in the last fifth of a second,
 * so the line the player sees is the blow itself, whichever way it goes. It starts behind the blade,
 * narrows toward the path of its tip and dies away; a burning weapon leaves it torn, as flame.
 */

const KEEP = 30;                           // how many past places are remembered
const FINE = 4;                            // how many rows are drawn from one of them to the next
const ROWS = (KEEP - 1) * FINE + 1;

const STRIKES = new Set(['ATTACK_1', 'ATTACK_2', 'ATTACK_3']);
// In these he lifts the weapon first: only the way down is a blow.
const RAISED = new Set(['WINDUP', 'SLAM_WINDUP', 'SPECIAL']);

const VERT = /* glsl */ `
attribute vec4 aLook;      // age 0-1; across, from the haft to the tip; how hard the blow is; metres along its path
varying vec4 vLook;
void main() {
    vLook = aLook;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform float uSeed;
uniform float uBurn;       // 0 bright steel, 1 flame
uniform float uGain;
uniform vec3 uHot;
uniform vec3 uBody;
varying vec4 vLook;
float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
    float age = vLook.x;
    float v = vLook.y;
    float run = vLook.w;
    float fresh = 1.0 - age;
    // The inner side closes on the tip's path as it ages: a crescent and not a slab.
    float inner = 0.06 + 0.78 * sqrt(age);
    float sheet = smoothstep(inner, inner + 0.42 * (1.0 - inner) + 0.05, v);
    float rim = smoothstep(0.80, 0.95, v);
    float hem = 1.0 - smoothstep(0.965, 1.0, v);

    // Steel: fine lines that run along with the blow, and the bright path of the tip.
    float lines = noise(vec2(v * 34.0 + uSeed, run * 0.7)) * 0.6 + noise(vec2(v * 71.0 - uSeed, run * 1.3)) * 0.4;
    float steel = (sheet * (0.1 + 0.62 * lines * lines) + rim * 0.62) * pow(fresh, 1.5);

    // Flame: eaten away from behind, the holes drifting upward.
    float n = noise(vec2(run * 3.1 + uSeed, v * 4.2 - uTime * 2.4)) * 0.62 + noise(vec2(run * 7.3 - uSeed, v * 9.0 - uTime * 4.6)) * 0.38;
    float heat = clamp(sheet * (0.5 + 0.5 * v) + 0.2 * rim + (n - 0.5) * 1.05 - age * 0.92, 0.0, 1.0);
    float flame = smoothstep(0.06, 0.5, heat) * (0.35 + 0.65 * fresh);

    float a = mix(steel, flame, uBurn) * hem * vLook.z;
    float white = mix(rim * fresh + 0.35 * sheet * lines * fresh, smoothstep(0.42, 0.95, heat), uBurn);
    gl_FragColor = vec4(mix(uBody, uHot, clamp(white, 0.0, 1.0)) * uGain, clamp(a, 0.0, 1.0));
}`;

const _low = new THREE.Vector3();
const _tip = new THREE.Vector3();
const _own = new THREE.Vector3();

/** A smooth curve through four places, from the second to the third. */
const through = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

export class BladeTrail {
    /**
     * @param {object} o from, to: the part of the weapon that cuts, as heights on its haft (rig units);
     *                   hot, body: its colours; burn: 0 steel to 1 flame; life: seconds until it has gone;
     *                   gain: how bright (above 1 it glows)
     */
    constructor({ from, to, hot = 0xffffff, body = 0xb8d4ff, burn = 0, life = 0.18, gain = 1 }) {
        this.from = from;
        this.to = to;
        this.life = life;
        this.step = life / (KEEP - 5);     // least time between two places kept
        this.seen = [];                    // the newest last: { low, tip, age, k, run }
        this.spare = [];
        this.own = new THREE.Vector3();    // the tip as he holds it, seen from himself
        this.low = new THREE.Vector3();
        this.tip = new THREE.Vector3();
        this.known = false;
        this.settled = false;

        const geo = new THREE.BufferGeometry();
        this.pos = new THREE.BufferAttribute(new Float32Array(ROWS * 6), 3).setUsage(THREE.DynamicDrawUsage);
        this.look = new THREE.BufferAttribute(new Float32Array(ROWS * 8), 4).setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('position', this.pos);
        geo.setAttribute('aLook', this.look);
        const index = [];
        for (let i = 0; i < ROWS - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
        geo.setIndex(index);
        geo.setDrawRange(0, 0);
        this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
            uniforms: {
                uTime: fireClock, uSeed: { value: Math.random() * 40 }, uBurn: { value: burn }, uGain: { value: gain },
                uHot: { value: new THREE.Color(hot) }, uBody: { value: new THREE.Color(body) },
            },
            vertexShader: VERT, fragmentShader: FRAG,
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false, side: THREE.DoubleSide,
        }));
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 4;
        this.mesh.userData.isFlame = true;
        this.mesh.visible = false;
    }

    /** How hard he is striking at this moment, 0 to 1, from the way the tip has just moved. */
    blow(f, dt) {
        const was = this.settled;
        this.settled = !f.currentAction || f.currentAction.getEffectiveWeight() > 0.98;
        const settled = was && this.settled;          // at both ends of the step just taken
        if (!this.known) return 0;
        const speed = _own.distanceTo(this.own) / dt;
        const down = (this.own.y - _own.y) / dt;
        if (!STRIKES.has(f.state) && !(RAISED.has(f.state) && down > 0.35 * speed)) return 0;
        // While one clip still melts into the next the weapon flies where neither of them swings it.
        if (!settled) return 0;
        // A blow comes through at forty metres a second and more; carrying and lifting stay well under twenty.
        return Math.min(1, Math.max(0, (speed - 15) / 20));
    }

    remember(low, tip, k) {
        const { seen } = this;
        const last = seen[seen.length - 1];
        const before = seen[seen.length - 2];
        if (before && last.k > 0 && k > 0 && before.age < this.step) {
            // On a fast screen the newest place moves along with the weapon until it is worth keeping.
            last.low.copy(low);
            last.tip.copy(tip);
            last.age = 0;
            last.k = k;
            last.run = before.run + before.tip.distanceTo(tip);
            return;
        }
        const s = this.spare.pop() || { low: new THREE.Vector3(), tip: new THREE.Vector3(), age: 0, k: 0, run: 0 };
        s.low.copy(low);
        s.tip.copy(tip);
        s.age = 0;
        s.k = k;
        s.run = last ? last.run + last.tip.distanceTo(tip) : 0;
        seen.push(s);
        if (seen.length > KEEP) this.spare.push(seen.shift());
    }

    /** Call it when the weapon stands where it will be drawn. `group` is the weapon's own, a child of the bearer's root. */
    tick(dt, f, group) {
        if (dt <= 0) return;
        _own.set(0, this.to, 0).applyMatrix4(group.matrix);
        _tip.set(0, this.to, 0).applyMatrix4(group.matrixWorld);
        _low.set(0, this.from, 0).applyMatrix4(group.matrixWorld);
        const k = group.visible ? this.blow(f, dt) : 0;
        const { seen } = this;
        for (const s of seen) s.age += dt;
        while (seen.length && seen[0].age > this.life) this.spare.push(seen.shift());
        const last = seen[seen.length - 1];
        if (k > 0) {
            if (!last || last.k === 0) this.remember(this.low, this.tip, 0);      // it begins where the weapon was a moment ago
            this.remember(_low, _tip, k);
        } else if (last && last.k > 0) {
            this.remember(_low, _tip, 0);
        }
        this.own.copy(_own);
        this.low.copy(_low);
        this.tip.copy(_tip);
        this.known = true;
        this.draw();
    }

    draw() {
        const { seen, pos, look, mesh } = this;
        const n = seen.length;
        mesh.visible = n > 1;
        if (n < 2) return;
        const P = pos.array;
        const L = look.array;
        let row = 0;
        for (let i = 0; i < n - 1; i++) {
            const a = seen[Math.max(0, i - 1)], b = seen[i], c = seen[i + 1], d = seen[Math.min(n - 1, i + 2)];
            for (let j = 0; j < (i === n - 2 ? FINE + 1 : FINE); j++, row++) {
                const t = j / FINE;
                const o = row * 6;
                P[o] = through(a.low.x, b.low.x, c.low.x, d.low.x, t);
                P[o + 1] = through(a.low.y, b.low.y, c.low.y, d.low.y, t);
                P[o + 2] = through(a.low.z, b.low.z, c.low.z, d.low.z, t);
                P[o + 3] = through(a.tip.x, b.tip.x, c.tip.x, d.tip.x, t);
                P[o + 4] = through(a.tip.y, b.tip.y, c.tip.y, d.tip.y, t);
                P[o + 5] = through(a.tip.z, b.tip.z, c.tip.z, d.tip.z, t);
                const q = row * 8;
                L[q] = L[q + 4] = Math.min(1, (b.age + (c.age - b.age) * t) / this.life);
                L[q + 1] = 0;
                L[q + 5] = 1;
                L[q + 2] = L[q + 6] = b.k + (c.k - b.k) * t;
                L[q + 3] = L[q + 7] = b.run + (c.run - b.run) * t;
            }
        }
        mesh.geometry.setDrawRange(0, (row - 1) * 6);
        pos.needsUpdate = true;
        look.needsUpdate = true;
    }
}

/** Give a weapon rig a streak (see BladeTrail). It is drawn in world coordinates, with the rest of the rig's `world`. */
export function leaveTrail(rig, look) {
    const trail = new BladeTrail(look);
    const { tick } = rig;
    rig.trail = trail;
    rig.world = [...(rig.world || []), trail.mesh];
    rig.tick = (dt, f) => {
        if (tick) tick(dt, f);
        trail.tick(dt, f, rig.group);
    };
    return rig;
}
