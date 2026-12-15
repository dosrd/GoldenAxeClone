import * as THREE from 'three';
import { fireClock, firePalette, getGlowTexture } from './fireFx.js';
import { VirtualLight } from './render/lights.js';

/**
 * Weapons that hang and swing: a whip of fire, and an iron ball on a chain.
 *
 * The lash is a string of points in the world rather than a part of the body, so it lags behind
 * the hand, drags along the ground and folds over itself (Verlet steps with fixed link lengths).
 * A blow has to land where the game says it lands, though. For that the points are drawn onto a
 * path laid down for the blow (`follow`), so the line the player sees is the line that hurts.
 */

const STEP = 1 / 120;          // the longest physics step
const MAX_STEPS = 8;
const GRAVITY = 20;
const ITERATIONS = 14;
const SAMPLES = 60;            // how many points the drawn whip is made of

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const lerp = (a, b, t) => a + (b - a) * t;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _w = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _one = new THREE.Vector3(1, 1, 1);

/** Its children are placed in world coordinates, wherever in the scene tree the group itself hangs. */
export class WorldGroup extends THREE.Group {
    updateMatrixWorld() {
        this.matrixWorld.identity();
        for (const c of this.children) c.updateMatrixWorld(true);
    }

    updateWorldMatrix(up, down) {
        this.matrixWorld.identity();
        if (down) for (const c of this.children) c.updateWorldMatrix(false, true);
    }
}

// =============================================================================
// The string of points
// =============================================================================

export class Rope {
    /**
     * @param {object} o length in metres, nodes, radius (how far it stays off the ground),
     *                   tipWeight: how many times heavier the last point is than the others
     */
    constructor({ length = 3, nodes = 22, radius = 0.03, tipWeight = 1, gravity = GRAVITY, drag = 1.1 } = {}) {
        this.n = nodes;
        this.length = length;
        this.stretch = 1;              // >1 while a blow reaches further than the lash hangs
        this.radius = radius;
        this.gravity = gravity;
        this.drag = drag;
        this.p = new Float32Array(nodes * 3);
        this.q = new Float32Array(nodes * 3);
        this.start = new Float32Array(nodes * 3);
        this.w = new Float32Array(nodes).fill(1);      // how readily each point gives way
        this.w[0] = 0;
        this.w[nodes - 1] = 1 / tipWeight;
        this.lastAnchor = new THREE.Vector3();
        this.lastH = STEP;
        this.laid = false;
        this.path = null;
        this.speed = 0;                // how fast the tip is going, metres a second
        this.body = { x: 0, z: 0, r: 0, top: 0 };
        this.floorY = 0;
    }

    /** Hang it straight down from `anchor`, the spare length trailing off along `dir` on the ground. */
    lay(anchor, dirX = -1) {
        const seg = this.length / (this.n - 1);
        let x = anchor.x;
        let y = anchor.y;
        for (let i = 0; i < this.n; i++) {
            const k = i * 3;
            this.p[k] = x;
            this.p[k + 1] = y;
            this.p[k + 2] = anchor.z;
            if (y - seg > this.floorY + this.radius) y -= seg;
            else x += dirX * seg;
        }
        this.q.set(this.p);
        this.lastAnchor.copy(anchor);
        this.laid = true;
    }

    /**
     * Take a path for the next blow.
     * @param {(s: number, u: number, anchor: THREE.Vector3, out: THREE.Vector3) => void} path.at where the
     *        point a share `s` (0-1) along the lash is when the blow is `u` (0-1) through
     * @param {number} path.dur  how long the blow takes
     * @param {number} path.hold how long it stays out at the end of it
     * @param {number} path.fade how long until it hangs freely again
     * @param {number} path.reach length of the lash at the end of the blow
     */
    follow(path) {
        this.path = { hold: 0.1, fade: 0.25, reach: this.length, ...path, t: 0 };
    }

    release() {
        if (this.path) {
            const p = this.path;
            p.t = Math.max(p.t, p.dur + p.hold);
        }
    }

    /** Share of the points' place that is decided by the path just now. */
    pathWeight() {
        const p = this.path;
        if (!p) return 0;
        if (p.t < p.dur + p.hold) return smooth(p.t / Math.max(0.02, p.dur * (p.ease ?? 0.16)));
        return 1 - smooth((p.t - p.dur - p.hold) / p.fade);
    }

    update(dt, anchor) {
        if (!this.laid || anchor.distanceToSquared(this.lastAnchor) > 9) this.lay(anchor);
        if (dt <= 0) return;
        const { p, q, w, n } = this;
        this.start.set(p);

        const path = this.path;
        if (path) {
            path.t += dt;
            if (path.t >= path.dur + path.hold + path.fade) this.path = null;
        }
        // The lash reaches out for the blow and is drawn in again after it.
        const want = path && path.t < path.dur + path.hold ? path.reach / this.length : 1;
        this.stretch += (want - this.stretch) * Math.min(1, dt * (want > this.stretch ? 18 : 5));

        const steps = Math.min(MAX_STEPS, Math.max(1, Math.ceil(dt / STEP)));
        const h = dt / steps;
        const rest = (this.length * this.stretch) / (n - 1);
        const fall = this.gravity * h * h;
        const keep = Math.max(0, 1 - this.drag * h);
        const ground = this.floorY + this.radius;
        const { body } = this;
        for (let s = 1; s <= steps; s++) {
            const k = s / steps;
            p[0] = q[0] = lerp(this.lastAnchor.x, anchor.x, k);
            p[1] = q[1] = lerp(this.lastAnchor.y, anchor.y, k);
            p[2] = q[2] = lerp(this.lastAnchor.z, anchor.z, k);
            const ratio = (h / this.lastH) * keep;
            this.lastH = h;
            for (let i = 1; i < n; i++) {
                const j = i * 3;
                const x = p[j], y = p[j + 1], z = p[j + 2];
                p[j] += (x - q[j]) * ratio;
                p[j + 1] += (y - q[j + 1]) * ratio - fall;
                p[j + 2] += (z - q[j + 2]) * ratio;
                q[j] = x; q[j + 1] = y; q[j + 2] = z;
            }
            for (let it = 0; it < ITERATIONS; it++) {
                for (let i = 1; i < n; i++) {
                    const a = (i - 1) * 3, b = i * 3;
                    const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
                    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
                    const wa = w[i - 1], wb = w[i];
                    const f = (d - rest) / d / (wa + wb);
                    p[a] += dx * f * wa; p[a + 1] += dy * f * wa; p[a + 2] += dz * f * wa;
                    p[b] -= dx * f * wb; p[b + 1] -= dy * f * wb; p[b + 2] -= dz * f * wb;
                }
                for (let i = 1; i < n; i++) {
                    const j = i * 3;
                    if (p[j + 1] < ground) {
                        p[j + 1] = ground;
                        q[j] += (p[j] - q[j]) * 0.05;         // it drags on the ground
                        q[j + 2] += (p[j + 2] - q[j + 2]) * 0.05;
                    }
                    if (i > 1 && body.r > 0 && p[j + 1] < body.top) {
                        const bx = p[j] - body.x, bz = p[j + 2] - body.z;
                        const d2 = bx * bx + bz * bz;
                        if (d2 < body.r * body.r) {
                            const d = Math.sqrt(d2) || 1e-3;
                            p[j] = body.x + (bx / d) * body.r;
                            p[j + 2] = body.z + (bz / d) * body.r;
                        }
                    }
                }
            }
        }
        this.lastAnchor.copy(anchor);

        const pull = this.pathWeight();
        if (pull > 0 && path) {
            const u = clamp01(path.t / path.dur);
            for (let i = 1; i < n; i++) {
                const j = i * 3;
                path.at(i / (n - 1), u, anchor, _a, path);
                p[j] = lerp(p[j], _a.x, pull);
                p[j + 1] = Math.max(ground, lerp(p[j + 1], _a.y, pull));
                p[j + 2] = lerp(p[j + 2], _a.z, pull);
                // Let go, it carries on with a part of the speed it had.
                for (let c = 0; c < 3; c++) q[j + c] = p[j + c] - ((p[j + c] - this.start[j + c]) / steps) * 0.3;
            }
        }
        const e = (n - 1) * 3;
        this.speed = Math.hypot(p[e] - this.start[e], p[e + 1] - this.start[e + 1], p[e + 2] - this.start[e + 2]) / dt;
    }

    /** Where the lash is a share `s` (0-1) along its length, as a smooth curve through the points. */
    pointAt(s, out) {
        const { p, n } = this;
        const f = clamp01(s) * (n - 1);
        const i = Math.min(n - 2, Math.floor(f));
        const t = f - i;
        const i0 = Math.max(0, i - 1) * 3, i1 = i * 3, i2 = (i + 1) * 3, i3 = Math.min(n - 1, i + 2) * 3;
        const t2 = t * t, t3 = t2 * t;
        const w0 = -0.5 * t3 + t2 - 0.5 * t;
        const w1 = 1.5 * t3 - 2.5 * t2 + 1;
        const w2 = -1.5 * t3 + 2 * t2 + 0.5 * t;
        const w3 = 0.5 * t3 - 0.5 * t2;
        return out.set(
            p[i0] * w0 + p[i1] * w1 + p[i2] * w2 + p[i3] * w3,
            p[i0 + 1] * w0 + p[i1 + 1] * w1 + p[i2 + 1] * w2 + p[i3 + 1] * w3,
            p[i0 + 2] * w0 + p[i1 + 2] * w1 + p[i2 + 2] * w2 + p[i3 + 2] * w3
        );
    }

    tip(out) {
        const e = (this.n - 1) * 3;
        return out.set(this.p[e], this.p[e + 1], this.p[e + 2]);
    }
}

// =============================================================================
// Paths for a blow
// =============================================================================

/**
 * Overhand crack. A loop rolls out along the lash from the hand: everything behind the loop already
 * lies straight along the aim, everything ahead of it is still folded back over the top. The loop
 * tightens as it runs, and when it reaches the tip the whole lash snaps out straight.
 * @param {THREE.Vector3} aim where the tip ends up (world)
 */
export function crackPath(aim, { dur = 0.2, hold = 0.12, fade = 0.3, reach = 5.5, loop = 0.62 } = {}) {
    const end = aim.clone();
    const dir = new THREE.Vector3();
    const up = new THREE.Vector3();
    return {
        dur, hold, fade, reach, ease: 0.3,
        at(s, u, anchor, out, path) {
            dir.copy(end).sub(anchor);
            const L = dir.length() || 1;
            dir.divideScalar(L);
            up.copy(_up).addScaledVector(dir, -dir.y).normalize();
            const along = s * L;
            const front = L * Math.pow(u, 1.55);
            const r = lerp(loop, 0.04, smooth(u));
            if (along <= front) {
                // A last shiver runs down it once it is out.
                const shiver = u >= 1 ? Math.sin(s * 17 - path.t * 70) * 0.07 * s * Math.max(0, 1 - (path.t - dur) / (hold + fade)) : 0;
                out.copy(anchor).addScaledVector(dir, along).addScaledVector(up, shiver);
                return;
            }
            const rest = along - front;
            const half = Math.PI * r;
            if (rest < half) {
                const a = rest / r;
                out.copy(anchor).addScaledVector(dir, front + r * Math.sin(a)).addScaledVector(up, r * (1 - Math.cos(a)));
            } else {
                const back = rest - half;
                out.copy(anchor).addScaledVector(dir, front - back * 0.9).addScaledVector(up, 2 * r + back * 0.12);
            }
        },
    };
}

/**
 * A stroke round the bearer: the tip trails the hand through the turn and comes past it at the end.
 * Angles are about the upright axis, 0 along world +X, growing toward the camera (+Z).
 * @param {{x: number, z: number}} centre a live position: the stroke goes with the bearer
 */
export function arcPath(centre, { from, to, reach = 3, height = 1.2, tipHeight = null, dur = 0.3, hold = 0.02, fade = 0.3, lag = 0.9, floorY = 0, ease = 0.22 } = {}) {
    const low = tipHeight ?? height;
    const turn = Math.sign(to - from) || 1;
    return {
        dur, hold, fade, reach, ease,
        at(s, u, anchor, out) {
            const k = u * u * (3 - 2 * u);
            // The lag eats into the turn at the start and is made good by the end.
            const a = lerp(from, to, k) - turn * lag * Math.pow(s, 1.25) * (1 - 0.75 * smooth((u - 0.55) / 0.45));
            const r = reach * s;
            const drop = smooth(s / 0.5);
            _c.set(
                centre.x + Math.cos(a) * r,
                floorY + lerp(height, low, drop),
                centre.z + Math.sin(a) * r
            );
            // It leaves from the hand, wherever the hand has got to.
            out.copy(anchor).lerp(_c, smooth(s / 0.22));
        },
    };
}

/**
 * Round and round the hand: over the bearer's head, or (`wheel`) as a spinning wheel before him,
 * square to the world heading `ahead` (+1 or -1 along x). `turns` a second, the tip trailing by `lag`.
 */
export function spinPath({ turns = 1.6, reach = 2.6, lift = 0.35, lag = 1.5, dur = 1, hold = 0, fade = 0.4, from = 0, way = 1, wheel = false, ahead = 1, ease = 0.25 } = {}) {
    return {
        dur, hold, fade, reach, ease,
        at(s, u, anchor, out, path) {
            const a = from + way * (path.t * turns * Math.PI * 2 - lag * Math.pow(s, 1.15));
            const r = reach * s;
            if (wheel) out.set(anchor.x + ahead * (0.1 + 0.2 * s), anchor.y + Math.sin(a) * r, anchor.z + Math.cos(a) * r);
            else out.set(anchor.x + Math.cos(a) * r, anchor.y + lift * smooth(s / 0.6) + Math.sin(a * 2 + 0.6) * 0.05 * r, anchor.z + Math.sin(a) * r);
        },
    };
}

/**
 * The head of a chain thrown over the top: from behind the bearer, over his head and down onto `aim` (world).
 * The chain follows it taut, with a little sag while it is in the air.
 */
export function hurlPath(aim, { dur = 0.24, hold = 0.2, fade = 0.4, reach = 3, rise = 1.5, back = 1.1 } = {}) {
    const end = aim.clone();
    const dir = new THREE.Vector3();
    return {
        dur, hold, fade, reach, ease: 0.35,
        at(s, u, anchor, out) {
            dir.copy(end).sub(anchor);
            const drop = dir.y;
            dir.y = 0;
            const far = dir.length() || 1;
            dir.divideScalar(far);
            const k = Math.pow(u, 1.35);
            const along = lerp(-back, far, k);
            const up = lerp(0.5, drop, k) + rise * Math.sin(Math.PI * Math.min(1, k * 1.04)) * (1 - 0.25 * k);
            out.copy(anchor).addScaledVector(dir, along * s);
            out.y += up * s + Math.sin(Math.PI * s) * 0.22 * (1 - u);
        },
    };
}

/** A lash held straight out from a man who turns on the spot: `heading()` is the world angle of his arm now, `inner` how far out it starts. */
export function turningPath(centre, heading, { reach = 4, inner = 0, height = 1.1, tipHeight = 0.3, lag = 1, dur = 0.5, hold = 0, fade = 0.35, way = 1, floorY = 0, ease = 0.2 } = {}) {
    return {
        dur, hold, fade, reach, ease,
        at(s, u, anchor, out) {
            const a = heading() - way * lag * Math.pow(s, 1.2);
            const r = lerp(inner, reach, s);
            _c.set(centre.x + Math.cos(a) * r, floorY + lerp(height, tipHeight, smooth(s / 0.5)), centre.z + Math.sin(a) * r);
            out.copy(anchor).lerp(_c, smooth(s / 0.22));
        },
    };
}

// =============================================================================
// Sparks
// =============================================================================

const EMBER_VERT = /* glsl */ `
attribute vec2 corner;
attribute vec2 look;       // size, heat
varying vec2 vCorner;
varying float vHeat;
void main() {
    vCorner = corner;
    vHeat = look.y;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    mv.xy += corner * look.x;
    gl_Position = projectionMatrix * mv;
}`;
const EMBER_FRAG = /* glsl */ `
uniform vec3 uHot;
uniform vec3 uCool;
varying vec2 vCorner;
varying float vHeat;
void main() {
    float d = 1.0 - clamp(length(vCorner), 0.0, 1.0);
    float a = d * d * smoothstep(0.0, 0.25, vHeat);
    gl_FragColor = vec4(mix(uCool, uHot, vHeat) * 2.4, a);
}`;

/** A handful of embers that fly off a burning weapon, drift and go out. Drawn in one call. */
export class Embers {
    constructor(count = 48, palette = firePalette()) {
        this.count = count;
        this.pos = new Float32Array(count * 3);
        this.vel = new Float32Array(count * 3);
        this.life = new Float32Array(count);
        this.span = new Float32Array(count).fill(1);
        this.size = new Float32Array(count);
        this.next = 0;
        this.owed = 0;
        const geo = new THREE.BufferGeometry();
        const corners = new Float32Array(count * 8);
        const index = [];
        for (let i = 0; i < count; i++) {
            corners.set([-1, -1, 1, -1, 1, 1, -1, 1], i * 8);
            const v = i * 4;
            index.push(v, v + 1, v + 2, v, v + 2, v + 3);
        }
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 12), 3).setUsage(THREE.DynamicDrawUsage));
        geo.setAttribute('corner', new THREE.BufferAttribute(corners, 2));
        geo.setAttribute('look', new THREE.BufferAttribute(new Float32Array(count * 8), 2).setUsage(THREE.DynamicDrawUsage));
        geo.setIndex(index);
        this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
            uniforms: { uHot: { value: palette.core }, uCool: { value: palette.mid } },
            vertexShader: EMBER_VERT, fragmentShader: EMBER_FRAG,
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
        }));
        this.mesh.frustumCulled = false;
        this.mesh.userData.isFlame = true;
        this.mesh.renderOrder = 5;
    }

    emit(at, vx, vy, vz, life = 0.6, size = 0.02) {
        const i = this.next;
        this.next = (i + 1) % this.count;
        const k = i * 3;
        this.pos[k] = at.x; this.pos[k + 1] = at.y; this.pos[k + 2] = at.z;
        this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
        this.life[i] = this.span[i] = life;
        this.size[i] = size;
    }

    update(dt) {
        const pos = this.mesh.geometry.attributes.position;
        const look = this.mesh.geometry.attributes.look;
        for (let i = 0; i < this.count; i++) {
            const k = i * 3;
            const alive = this.life[i] > 0;
            if (alive) {
                this.life[i] -= dt;
                this.vel[k] *= 1 - 1.4 * dt;
                this.vel[k + 2] *= 1 - 1.4 * dt;
                this.vel[k + 1] += (1.3 - this.vel[k + 1] * 1.1) * dt;      // the heat carries them up
                this.pos[k] += (this.vel[k] + Math.sin(this.life[i] * 13 + i) * 0.35) * dt;
                this.pos[k + 1] += this.vel[k + 1] * dt;
                this.pos[k + 2] += this.vel[k + 2] * dt;
            }
            const heat = Math.max(0, this.life[i] / this.span[i]);
            const size = alive ? this.size[i] * (0.45 + 0.55 * heat) : 0;
            for (let c = 0; c < 4; c++) {
                pos.setXYZ(i * 4 + c, this.pos[k], this.pos[k + 1], this.pos[k + 2]);
                look.setXY(i * 4 + c, size, heat);
            }
        }
        pos.needsUpdate = true;
        look.needsUpdate = true;
    }
}

// =============================================================================
// The whip of fire
// =============================================================================

const NOISE = /* glsl */ `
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
float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
        v += a * noise(p);
        p = p * 2.03 + 17.7;
        a *= 0.5;
    }
    return v;
}`;

const CORD_VERT = /* glsl */ `
attribute float aS;
attribute float aRing;
varying float vS;
varying float vRing;
varying vec3 vN;
void main() {
    vS = aS;
    vRing = aRing;
    vN = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const CORD_FRAG = /* glsl */ `
uniform float uTime;
uniform float uLength;
uniform float uHeat;
uniform vec3 uCore;
uniform vec3 uMid;
varying float vS;
varying float vRing;
varying vec3 vN;
${NOISE}
void main() {
    float m = vS * uLength;                                  // metres from the hand
    // Plaited hide near the hand with fire between its strands; further out the fire has eaten it.
    float plait = abs(fract(m * 13.0 + vRing * 2.0) - 0.5) * abs(fract(m * 13.0 - vRing * 2.0) - 0.5) * 4.0;
    float run = 0.5 + 0.5 * sin(m * 6.0 - uTime * 13.0);
    float n = fbm(vec2(m * 8.0 - uTime * 2.0, vRing * 3.0 + uTime * 0.6));
    float burn = smoothstep(0.12, 1.0, m) * smoothstep(0.5, 0.95, uHeat * 0.72 + n * 0.62 + 0.12 * run);
    vec3 hide = vec3(0.075, 0.038, 0.024) * (0.45 + plait * 1.2) * (0.5 + 0.5 * max(vN.z, 0.0));
    vec3 fire = mix(uMid * 0.8, uCore, smoothstep(0.4, 0.85, n + 0.22 * run)) * (0.95 + 0.75 * run) * (0.55 + 0.5 * uHeat);
    float seam = smoothstep(0.2, 0.03, plait) * smoothstep(0.0, 0.25, m);
    vec3 col = mix(hide + uMid * seam * 1.25 * uHeat, fire, burn);
    gl_FragColor = vec4(col, 1.0);
}`;

// Two sheets of flame stand off a line, one to each side of it as the camera sees it. The side that
// faces up burns tall; the side that faces down is a fringe. What the line has just swept through
// drags the flames' ends along behind.
const SHEET_VERT = /* glsl */ `
attribute vec3 aTan;
attribute vec3 aWind;
attribute float aS;
attribute vec2 aSide;      // 0 at the line to 1 at the flame's edge; which side of the line
uniform float uTall;
uniform vec2 uEnds;        // how tall it burns at either end, as a share of the middle
varying vec2 vUv;
void main() {
    vUv = vec2(aS, aSide.x);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec2 t = (modelViewMatrix * vec4(aTan, 0.0)).xy;
    float tl = length(t);
    vec2 n = tl > 1e-4 ? vec2(-t.y, t.x) / tl : vec2(1.0, 0.0);
    n *= aSide.y;
    float tall = uTall * mix(0.3, 1.0, smoothstep(-0.35, 0.85, n.y));
    tall *= mix(uEnds.x, 1.0, smoothstep(0.02, 0.22, aS)) * mix(1.0, uEnds.y, smoothstep(0.78, 1.0, aS));
    vec2 lean = normalize(n + vec2(0.0, 0.75 * aSide.x));
    vec2 wind = (modelViewMatrix * vec4(aWind, 0.0)).xy;
    mv.xy += (lean * tall + wind) * aSide.x;
    mv.z += 0.01;
    gl_Position = projectionMatrix * mv;
}`;
const SHEET_FRAG = /* glsl */ `
uniform float uTime;
uniform float uSeed;
uniform float uLength;
uniform float uHeat;
uniform float uIntensity;
uniform vec2 uFade;        // metres over which the fire takes hold at either end
uniform vec3 uCore;
uniform vec3 uMid;
uniform vec3 uEdge;
varying vec2 vUv;
${NOISE}
void main() {
    float m = vUv.x * uLength;
    float v = vUv.y;
    float warp = fbm(vec2(m * 1.8 + uSeed, v * 1.2 - uTime * 1.5));
    float body = fbm(vec2(m * 3.4 + (warp - 0.5) * 1.8 + uSeed * 2.0, v * 1.8 - uTime * 2.8));
    float lick = fbm(vec2(m * 8.5 - uSeed, v * 3.4 - uTime * 4.8));
    float heat = (1.0 - v) * 0.98 + (body - 0.5) * 1.9 + (lick - 0.5) * 0.8 - 0.36 - v * 0.26;
    heat *= smoothstep(0.0, uFade.x, m) * smoothstep(0.0, uFade.y, uLength - m);
    heat = clamp(heat * (0.72 + 0.28 * uHeat), 0.0, 1.0);
    vec3 col = mix(uEdge, uMid, smoothstep(0.05, 0.5, heat));
    col = mix(col, uCore, smoothstep(0.62, 1.0, heat) * 0.8);
    float a = smoothstep(0.03, 0.32, heat) * clamp(uHeat * 1.4, 0.0, 1.0);
    gl_FragColor = vec4(col * uIntensity, a);
}`;

/** Fire along a line that moves through the world: a whip's cord, the edge of a burning blade. */
export class FireLine {
    /**
     * @param {object} o samples: points along the line; tall: height of the flames in metres;
     *                   ends: how tall they are at either end (share); fade: metres they take to catch there
     */
    constructor({ samples = 24, palette = firePalette(), tall = 0.3, intensity = 1.3, ends = [0.6, 0.6], fade = [0.1, 0.1] } = {}) {
        this.samples = samples;
        const n = samples + 1;
        const geo = new THREE.BufferGeometry();
        const aS = new Float32Array(n * 4);
        const aSide = new Float32Array(n * 8);
        const idx = [];
        for (let i = 0; i < n; i++) {
            for (let k = 0; k < 4; k++) {
                const v = i * 4 + k;
                aS[v] = i / samples;
                aSide[v * 2] = k % 2;
                aSide[v * 2 + 1] = k < 2 ? 1 : -1;
            }
            if (i < samples) for (const o of [0, 2]) {
                const a = i * 4 + o;
                idx.push(a, a + 1, a + 4, a + 1, a + 5, a + 4);
            }
        }
        for (const name of ['position', 'aTan', 'aWind']) {
            geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * 12), 3).setUsage(THREE.DynamicDrawUsage));
        }
        geo.setAttribute('aS', new THREE.BufferAttribute(aS, 1));
        geo.setAttribute('aSide', new THREE.BufferAttribute(aSide, 2));
        geo.setIndex(idx);
        this.tall = { value: tall };
        this.length = { value: 1 };
        this.heat = { value: 1 };
        this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
            uniforms: {
                uTime: fireClock, uSeed: { value: Math.random() * 40 }, uLength: this.length, uHeat: this.heat, uTall: this.tall,
                uIntensity: { value: intensity }, uEnds: { value: new THREE.Vector2(...ends) }, uFade: { value: new THREE.Vector2(...fade) },
                uCore: { value: palette.core }, uMid: { value: palette.mid }, uEdge: { value: palette.edge },
            },
            vertexShader: SHEET_VERT, fragmentShader: SHEET_FRAG,
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false, side: THREE.DoubleSide,
        }));
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 4;
        this.mesh.userData.isFlame = true;
        const a = geo.attributes;
        this.buffers = [a.position, a.aTan, a.aWind];
    }

    /** Place sample `i`: where it is, which way the line runs there, how far the flame's end is dragged. */
    set(i, at, tan, wind) {
        const [pos, dir, drag] = this.buffers;
        for (let k = i * 4; k < i * 4 + 4; k++) {
            pos.setXYZ(k, at.x, at.y, at.z);
            dir.setXYZ(k, tan.x, tan.y, tan.z);
            drag.setXYZ(k, wind.x, wind.y, wind.z);
        }
    }

    done() {
        for (const b of this.buffers) b.needsUpdate = true;
    }
}

/** Braided hide that turns to fire an arm's length from the hand. */
export class FireWhip {
    constructor({ length = 3.5, colorHex = 0xff5a14, coreHex = 0xfff0a8, scale = 1 } = {}) {
        this.rope = new Rope({ length: length * scale, nodes: 24, radius: 0.035 * scale, drag: 1.3 });
        this.scale = scale;
        this.heat = 1;                 // flares with a blow and with the bearer's temper
        this.heatWant = 1;
        this.world = new WorldGroup();
        const pal = firePalette(colorHex, coreHex);
        this.palette = pal;
        const time = fireClock;

        const ring = 7;
        const tube = new THREE.BufferGeometry();
        const nv = (SAMPLES + 1) * ring;
        const aS = new Float32Array(nv);
        const aRing = new Float32Array(nv);
        const idx = [];
        for (let i = 0; i <= SAMPLES; i++) {
            for (let j = 0; j < ring; j++) {
                aS[i * ring + j] = i / SAMPLES;
                aRing[i * ring + j] = j / ring;
                if (i < SAMPLES) {
                    const a = i * ring + j, b = i * ring + ((j + 1) % ring), c = a + ring, d = b + ring;
                    idx.push(a, b, c, b, d, c);
                }
            }
        }
        tube.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
        tube.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
        tube.setAttribute('aS', new THREE.BufferAttribute(aS, 1));
        tube.setAttribute('aRing', new THREE.BufferAttribute(aRing, 1));
        tube.setIndex(idx);
        this.uLength = { value: this.rope.length };
        this.uHeat = { value: 1 };
        this.cord = new THREE.Mesh(tube, new THREE.ShaderMaterial({
            uniforms: { uTime: time, uLength: this.uLength, uHeat: this.uHeat, uCore: { value: pal.core }, uMid: { value: pal.mid } },
            vertexShader: CORD_VERT, fragmentShader: CORD_FRAG, fog: false, toneMapped: false, side: THREE.DoubleSide,
        }));
        this.ring = ring;

        this.fire = new FireLine({ samples: SAMPLES, palette: pal, tall: 0.3 * scale, intensity: 1.35, ends: [0.5, 0.55], fade: [0.9, 0.05] });
        this.fire.length = this.uLength;
        this.fire.heat = this.uHeat;
        Object.assign(this.fire.mesh.material.uniforms, { uLength: this.uLength, uHeat: this.uHeat });

        this.tipGlow = new THREE.Sprite(new THREE.SpriteMaterial({
            map: getGlowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
        }));
        this.tipGlow.material.color.copy(pal.mid).multiplyScalar(1.6);
        this.tipGlow.renderOrder = 4;
        this.embers = new Embers(56, pal);
        this.light = new VirtualLight(colorHex, 16, 6.5, 1.7);
        this.light.priority = 1.2;
        this.cord.frustumCulled = false;
        this.cord.userData.isFlame = true;
        this.world.add(this.cord, this.fire.mesh, this.tipGlow, this.embers.mesh, this.light);
    }

    update(dt, anchor) {
        const rope = this.rope;
        rope.update(dt, anchor);
        this.heat += (this.heatWant * (1 + Math.min(0.55, rope.speed * 0.016)) - this.heat) * Math.min(1, dt * 12);
        this.uHeat.value = this.heat;
        this.uLength.value = rope.length * rope.stretch;
        this.fire.tall.value = 0.3 * this.scale * (0.55 + 0.5 * this.heat);

        const pos = this.cord.geometry.attributes.position;
        const nor = this.cord.geometry.attributes.normal;
        const ring = this.ring;
        const tan = _b;
        const side = _c;
        const bin = _d;
        rope.pointAt(0, _a);
        // Two directions square to the cord are carried along it, so the plait does not twist.
        side.set(0, 0, 1);
        for (let i = 0; i <= SAMPLES; i++) {
            const s = i / SAMPLES;
            rope.pointAt(s, _a);
            rope.pointAt(Math.min(1, s + 0.012), tan);
            if (s > 0.987) { rope.pointAt(s - 0.012, bin); tan.copy(_a).sub(bin); } else tan.sub(_a);
            if (tan.lengthSq() < 1e-10) tan.set(0, -1, 0);
            tan.normalize();
            side.addScaledVector(tan, -side.dot(tan));
            if (side.lengthSq() < 1e-6) side.set(tan.y, -tan.x, 0.001);
            side.normalize();
            bin.crossVectors(tan, side);
            // Thick at the hand, a cracker's width at the tip.
            const r = this.scale * lerp(0.034, 0.0095, Math.pow(s, 0.7)) * (s < 0.03 ? 1.25 : 1);
            for (let j = 0; j < ring; j++) {
                const a = (j / ring) * Math.PI * 2;
                const cx = Math.cos(a), sx = Math.sin(a);
                const nx = side.x * cx + bin.x * sx, ny = side.y * cx + bin.y * sx, nz = side.z * cx + bin.z * sx;
                const v = i * ring + j;
                pos.setXYZ(v, _a.x + nx * r, _a.y + ny * r, _a.z + nz * r);
                nor.setXYZ(v, nx, ny, nz);
            }
            // The flames trail the way the cord has come.
            const at = s * (rope.n - 1);
            const k0 = Math.min(rope.n - 2, Math.floor(at));
            const f = at - k0;
            const back = dt > 0 ? -0.03 / Math.max(dt, 0.006) : 0;
            const lag = (c) => {
                const j = k0 * 3 + c;
                return lerp(rope.p[j] - rope.start[j], rope.p[j + 3] - rope.start[j + 3], f) * back;
            };
            _w.set(lag(0), lag(1), lag(2)).clampLength(0, 0.42 * this.scale);
            this.fire.set(i, _a, tan, _w);
        }
        pos.needsUpdate = nor.needsUpdate = true;
        this.fire.done();

        rope.tip(_a);
        this.tipGlow.position.copy(_a);
        this.tipGlow.scale.setScalar(this.scale * (0.42 + 0.22 * this.heat + Math.min(0.5, rope.speed * 0.02)));
        // The light goes with the cord, but never so near the man that it burns him white.
        const at = this.light.position;
        rope.pointAt(0.6, at);
        at.y = Math.max(at.y, rope.floorY + 0.5) + 0.2;
        const ox = at.x - rope.body.x, oz = at.z - rope.body.z;
        const off = Math.hypot(ox, oz) || 1e-3;
        const clear = 1.5 * this.scale;
        if (off < clear) {
            at.x = rope.body.x + (ox / off) * clear;
            at.z = rope.body.z + (oz / off) * clear;
        }
        this.light.intensity = (5 + 13 * this.heat) * (0.88 + 0.12 * Math.sin(fireClock.value * 21));

        // Sparks: a few off a still lash, a spray off a fast one.
        this.embers.owed += dt * (9 + Math.min(130, rope.speed * 7));
        while (this.embers.owed >= 1) {
            this.embers.owed -= 1;
            const s = 0.15 + Math.pow(Math.random(), 0.6) * 0.85;
            rope.pointAt(s, _a);
            const k = Math.min(rope.n - 1, Math.max(1, Math.round(s * (rope.n - 1)))) * 3;
            const f = 0.22 / Math.max(dt, 1e-3);
            this.embers.emit(_a,
                (rope.p[k] - rope.start[k]) * f + (Math.random() - 0.5) * 0.9,
                (rope.p[k + 1] - rope.start[k + 1]) * f + 0.5 + Math.random() * 0.9,
                (rope.p[k + 2] - rope.start[k + 2]) * f + (Math.random() - 0.5) * 0.9,
                0.35 + Math.random() * 0.55, this.scale * (0.011 + Math.random() * 0.013));
        }
        this.embers.update(dt);
    }
}

// =============================================================================
// The ball and chain
// =============================================================================

let linkGeo = null;
function getLinkGeometry() {
    if (!linkGeo) {
        // One link, long axis on Y, a metre long: scaled to the pitch of the chain.
        linkGeo = new THREE.TorusGeometry(0.34, 0.13, 7, 14);
        linkGeo.scale(0.78, 1.5, 1);
        linkGeo.userData.shared = true;
    }
    return linkGeo;
}

/** A heavy thing on the end of a chain. `head` is any object, modelled about its own centre. */
export class ChainHead {
    constructor({ head, length = 0.9, radius = 0.2, material, scale = 1, pitch = 0.085 } = {}) {
        this.rope = new Rope({ length: length * scale, nodes: 9, radius: radius * scale, tipWeight: 7, gravity: 24, drag: 0.7 });
        this.scale = scale;
        this.pitch = pitch * scale;
        this.headRadius = radius * scale;
        this.world = new WorldGroup();
        this.maxLinks = 72;
        this.links = new THREE.InstancedMesh(getLinkGeometry(), material, this.maxLinks);
        this.links.frustumCulled = false;
        this.links.castShadow = true;
        this.links.receiveShadow = true;
        this.links.count = 0;
        this.head = head;
        head.scale.multiplyScalar(scale);
        this.world.add(this.links, head);
        this.spin = 0;
    }

    update(dt, anchor) {
        const rope = this.rope;
        rope.update(dt, anchor);
        const len = rope.length * rope.stretch;
        const count = Math.min(this.maxLinks, Math.max(2, Math.round(len / this.pitch)));
        this.links.count = count;
        const size = this.pitch * 1.22;
        for (let i = 0; i < count; i++) {
            const s = (i + 0.5) / count;
            rope.pointAt(s - 0.3 / count, _a);
            rope.pointAt(s + 0.3 / count, _b);
            _c.copy(_b).sub(_a);
            if (_c.lengthSq() < 1e-10) _c.set(0, -1, 0);
            _c.normalize();
            _q.setFromUnitVectors(_up, _c);
            _q2.setFromAxisAngle(_up, i % 2 ? Math.PI / 2 : 0);      // every other link lies across the last
            _q.multiply(_q2);
            _a.add(_b).multiplyScalar(0.5);
            _m.compose(_a, _q, _d.copy(_one).multiplyScalar(size));
            this.links.setMatrixAt(i, _m);
        }
        this.links.instanceMatrix.needsUpdate = true;

        // The head hangs off the last link and turns slowly about the chain.
        rope.tip(_a);
        rope.pointAt(0.9, _b);
        _c.copy(_a).sub(_b);
        if (_c.lengthSq() < 1e-10) _c.set(0, -1, 0);
        _c.normalize();
        this.spin += dt * (0.4 + rope.speed * 0.25);
        _q.setFromUnitVectors(_d.set(0, -1, 0), _c);
        this.head.quaternion.slerp(_q.multiply(_q2.setFromAxisAngle(_up, this.spin)), Math.min(1, dt * 22));
        this.head.position.copy(_a).addScaledVector(_c, this.headRadius * 0.82);
    }
}
