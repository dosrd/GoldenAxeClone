import * as THREE from 'three';
import { fireClock } from './fireFx.js';
import { applyAtmosphereUniforms } from './render/pipeline.js';

/**
 * A cloak made of cloth.
 *
 * Its upper edge is pinned to the wearer's back; the rest is a grid of points in the world that keep their
 * distance from one another, fall, catch the air and are pushed out of the body. The grid is coarse (about
 * a hundred points) and is drawn as a smooth surface laid through it, so it costs next to nothing.
 */

const STEP = 1 / 80;
const MAX_STEPS = 4;
const ITERATIONS = 6;
const GRAVITY = 15;
const DRAG = 1.7;               // how strongly the air holds it back, per second
const FINE = 3;                 // drawn points for each point of the grid

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _back = new THREE.Vector3();
const _side = new THREE.Vector3();

// The body the cloth lies on: rods between joints, and how far the cloth stays off each end of them (gear
// units: 1 = hip height). A joint is a place between the left bone and the right one, or a bone of the back
// and how far to the wearer's left of it.
const BODY = [
    { a: ['leftarm', 'rightarm', 0.3], b: ['spine1', 0.085], ra: 0.182, rb: 0.186 },
    { a: ['leftarm', 'rightarm', 0.7], b: ['spine1', -0.085], ra: 0.182, rb: 0.186 },
    { a: ['spine1', 0.085], b: ['leftupleg', 'rightupleg', 0.06], ra: 0.186, rb: 0.212 },
    { a: ['spine1', -0.085], b: ['leftupleg', 'rightupleg', 0.94], ra: 0.186, rb: 0.212 },
    { a: ['leftupleg', 'rightupleg', 0], b: ['leftleg', 'rightleg', 0], ra: 0.195, rb: 0.135 },
    { a: ['leftupleg', 'rightupleg', 1], b: ['leftleg', 'rightleg', 1], ra: 0.195, rb: 0.135 },
    { a: ['leftleg', 'rightleg', 0], b: ['leftfoot', 'rightfoot', 0], ra: 0.125, rb: 0.11 },
    { a: ['leftleg', 'rightleg', 1], b: ['leftfoot', 'rightfoot', 1], ra: 0.125, rb: 0.11 },
];
const HOME = 9;                 // how strongly it is drawn back to where it hangs when he stands still

export class Drape {
    /**
     * @param {object} o
     * @param {THREE.Object3D} o.yoke what it hangs from: a child of the back bone, one unit of it being one gear unit
     * @param {Map<string, THREE.Object3D>} o.bones the wearer's bones by plain name
     * @param {THREE.Vector3[]} o.top its upper edge in the yoke's space, from the wearer's left to his right
     * @param {number} o.length from the upper edge to the hem, gear units
     * @param {number} o.flare how many times wider the hem is than the upper edge
     * @param {number} o.pad how much thicker than the plain body the wearer is, with his armour and his build
     * @param {THREE.Material} o.outer @param {THREE.Material} o.lining
     */
    constructor({ yoke, bones, top, length = 1.1, flare = 1.5, rows = 12, pad = 0, outer, lining }) {
        this.yoke = yoke;
        this.top = top;
        this.cols = top.length;
        this.rows = rows;
        this.length = length;
        this.flare = flare;
        this.pad = pad;
        const n = this.cols * rows;
        this.p = new Float32Array(n * 3);
        this.q = new Float32Array(n * 3);
        this.pin = new Float32Array(this.cols * 3);
        this.pinWas = new Float32Array(this.cols * 3);
        this.laid = false;
        this.lastH = STEP;
        this.floorY = 0;
        this.gusts = Math.random() * 50;

        // Every joint of those rods is worked out once a frame, whatever the number of rods that meet there.
        this.joints = new Map();
        const joint = (j) => {
            const key = j.join('/');
            if (!this.joints.has(key)) this.joints.set(key, { l: bones.get(j[0]), r: j.length === 3 ? bones.get(j[1]) : null, t: j[j.length - 1], at: new THREE.Vector3() });
            return this.joints.get(key);
        };
        this.body = BODY.map(({ a, b, ra, rb }) => {
            const A = joint(a), B = joint(b);
            return { ra, rb, from: A, to: B, A: A.at, B: B.at, r0: 0, r1: 0 };
        }).filter(({ from, to }) => from.l && to.l);
        this.home = new Float32Array(n * 3);
        this.back = new THREE.Vector3(0, 0, -1);
        this.drawn = HOME;

        // Links: [i, j, length in gear units, how hard it holds when pulled, and when pushed together].
        // Across its width the cloth is stiff both ways, so that a broad cloak stays broad.
        this.links = [];
        const gap = [];
        for (let c = 0; c + 1 < this.cols; c++) gap.push(top[c].distanceTo(top[c + 1]));
        const drop = length / (rows - 1);
        const wide = (r) => 1 + (flare - 1) * Math.pow(r / (rows - 1), 0.85);
        const at = (r, c) => r * this.cols + c;
        for (let r = 0; r < rows; r++) for (let c = 0; c < this.cols; c++) {
            if (r > 0) this.links.push([at(r - 1, c), at(r, c), drop, 1, 0.3]);
            if (c + 1 < this.cols && r > 0) this.links.push([at(r, c), at(r, c + 1), gap[c] * wide(r), 0.9, 0.55]);
            if (r > 0 && c + 1 < this.cols) {
                const diag = Math.hypot(drop, gap[c] * wide(r - 0.5));
                this.links.push([at(r - 1, c), at(r, c + 1), diag, 0.22, 0.12], [at(r - 1, c + 1), at(r, c), diag, 0.22, 0.12]);
            }
            if (r > 1) this.links.push([at(r - 2, c), at(r, c), drop * 2, 0.06, 0.06]);
            if (r > 0 && c > 1) this.links.push([at(r, c - 2), at(r, c), (gap[c - 1] + gap[c - 2]) * wide(r), 0.2, 0.2]);
        }

        // The drawn surface
        this.outCols = (this.cols - 1) * FINE + 1;
        this.outRows = (rows - 1) * FINE + 1;
        const m = this.outCols * this.outRows;
        this.mid = new Float32Array(this.outCols * rows * 3);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m * 3), 3).setUsage(THREE.DynamicDrawUsage));
        geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(m * 3), 3).setUsage(THREE.DynamicDrawUsage));
        const uv = new Float32Array(m * 2);
        const idx = [];
        for (let r = 0; r < this.outRows; r++) for (let c = 0; c < this.outCols; c++) {
            const k = r * this.outCols + c;
            uv[k * 2] = c / (this.outCols - 1);
            uv[k * 2 + 1] = r / (this.outRows - 1);
            if (r + 1 < this.outRows && c + 1 < this.outCols) idx.push(k, k + this.outCols, k + 1, k + 1, k + this.outCols, k + this.outCols + 1);
        }
        geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        geo.setIndex(idx);
        this.geo = geo;
        this.mesh = new THREE.Group();
        outer.side = THREE.FrontSide;
        lining.side = THREE.BackSide;
        outer.shadowSide = THREE.DoubleSide;
        for (const [mat, shadow] of [[outer, true], [lining, false]]) {
            const o = new THREE.Mesh(geo, mat);
            o.frustumCulled = false;
            o.castShadow = shadow;
            o.receiveShadow = true;
            this.mesh.add(o);
        }
        this.mesh.visible = false;
        this.weave = [];
        for (let k = 0; k < FINE; k++) {
            const t = k / FINE, t2 = t * t, t3 = t2 * t;
            this.weave.push([-0.5 * t + t2 - 0.5 * t3, 1 - 2.5 * t2 + 1.5 * t3, 0.5 * t + 2 * t2 - 1.5 * t3, -0.5 * t2 + 0.5 * t3]);
        }
    }

    /** Where it would hang, straight down behind the wearer, if he never moved. */
    settle() {
        const size = this.size;
        // Which way his back faces; lying down it faces the ground, and the last answer still holds.
        _back.set(0, 0, -1).transformDirection(this.yoke.matrixWorld).setY(0);
        if (_back.lengthSq() > 0.06) this.back.copy(_back).normalize();
        _back.copy(this.back);
        _side.set(-_back.z, 0, _back.x);
        const mid = (this.cols - 1) / 2;
        for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) {
            const v = r / (this.rows - 1);
            const k = (r * this.cols + c) * 3;
            const spread = ((c - mid) / mid) * 0.5 * (this.flare - 1) * v * this.top[0].distanceTo(this.top[this.cols - 1]) * size;
            const off = (0.05 + 0.16 * v) * size;
            this.home[k] = this.pin[c * 3] + _back.x * off - _side.x * spread;
            this.home[k + 1] = Math.max(this.floorY + 0.02, this.pin[c * 3 + 1] - v * this.length * size);
            this.home[k + 2] = this.pin[c * 3 + 2] + _back.z * off - _side.z * spread;
        }
    }

    lay() {
        this.p.set(this.home);
        this.q.set(this.home);
        this.pinWas.set(this.pin);
        this.laid = true;
    }

    /**
     * Call once a frame, after the wearer has moved and his bones stand where they will be drawn.
     * @param {number} dt @param {number} floorY height of the ground under him
     * @param {boolean} standing lying down, his cloak falls where it will
     */
    update(dt, floorY = 0, standing = true) {
        this.floorY = floorY;
        this.drawn += ((standing ? HOME : 0) - this.drawn) * Math.min(1, dt * 8);
        this.yoke.updateWorldMatrix(true, false);
        this.size = this.yoke.matrixWorld.getMaxScaleOnAxis();
        for (let c = 0; c < this.cols; c++) {
            _v.copy(this.top[c]).applyMatrix4(this.yoke.matrixWorld);
            this.pin[c * 3] = _v.x; this.pin[c * 3 + 1] = _v.y; this.pin[c * 3 + 2] = _v.z;
        }
        this.settle();
        for (const j of this.joints.values()) {
            j.at.setFromMatrixPosition(j.l.matrixWorld);
            if (j.r) j.at.lerp(_w.setFromMatrixPosition(j.r.matrixWorld), j.t);
            else j.at.addScaledVector(_side, j.t * this.size);
        }
        for (const c of this.body) {
            c.r0 = (c.ra + this.pad) * this.size;
            c.r1 = (c.rb + this.pad) * this.size;
        }
        if (!this.laid || Math.hypot(this.pin[0] - this.pinWas[0], this.pin[1] - this.pinWas[1], this.pin[2] - this.pinWas[2]) > 2.5) {
            this.lay();
            for (let i = 0; i < 40; i++) this.step(STEP, 1);
        }
        if (dt > 0) {
            const steps = Math.min(MAX_STEPS, Math.max(1, Math.ceil(dt / STEP - 0.2)));
            const h = Math.min(dt / steps, STEP * 1.6);
            for (let s = 1; s <= steps; s++) this.step(h, s / steps);
            this.pinWas.set(this.pin);
        }
        this.draw();
        this.mesh.visible = true;
    }

    step(h, share) {
        const { p, q, cols, rows, pin, pinWas, links, body, home, drawn } = this;
        const n = cols * rows;
        const keep = (h / this.lastH) * Math.exp(-DRAG * h);
        this.lastH = h;
        // Air that comes and goes, a little different at every height
        const t = fireClock.value + this.gusts;
        const gust = 1.1 * Math.sin(t * 0.9) + 0.7 * Math.sin(t * 2.3 + 1.7);
        const fall = GRAVITY * h * h;
        for (let i = cols; i < n; i++) {
            const k = i * 3;
            const v = Math.floor(i / cols) / (rows - 1);
            const x = p[k], y = p[k + 1], z = p[k + 2];
            p[k] = x + (x - q[k]) * keep + (gust * v + (home[k] - x) * drawn) * h * h;
            p[k + 1] = y + (y - q[k + 1]) * keep - fall;
            p[k + 2] = z + (z - q[k + 2]) * keep + (0.5 * Math.sin(t * 1.7 + (i % cols) * 0.8) * v + (home[k + 2] - z) * drawn) * h * h;
            q[k] = x; q[k + 1] = y; q[k + 2] = z;
        }
        for (let c = 0; c < cols * 3; c++) p[c] = lerp(pinWas[c], pin[c], share);

        const size = this.size;
        const reach = (this.length * size) / (rows - 1);
        for (let it = 0; it < ITERATIONS; it++) {
            for (const [a, b, rest, pulled, pushed] of links) {
                const i = a * 3, j = b * 3;
                const dx = p[j] - p[i], dy = p[j + 1] - p[i + 1], dz = p[j + 2] - p[i + 2];
                const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
                const want = rest * size;
                const k = ((d - want) / d) * (d > want ? pulled : pushed);
                const held = a < cols;
                const f = held ? k : k * 0.5;
                if (!held) { p[i] += dx * f; p[i + 1] += dy * f; p[i + 2] += dz * f; }
                p[j] -= dx * f; p[j + 1] -= dy * f; p[j + 2] -= dz * f;
            }
            // However hard he stops or turns, it neither stands up over his shoulders nor wraps round to his front.
            if (it === 0) for (let i = cols; i < n; i++) {
                const k = i * 3, c = (i % cols) * 3;
                const v = Math.floor(i / cols) / (rows - 1);
                const firm = 0.4 * (drawn / HOME);
                const over = p[k + 1] - (p[c + 1] - 0.34 * v * this.length * size);
                if (over > 0) { p[k + 1] -= over * firm; q[k + 1] += (p[k + 1] - q[k + 1]) * firm; }
                const ahead = -((p[k] - p[c]) * this.back.x + (p[k + 2] - p[c + 2]) * this.back.z) - 0.04 * size;
                if (ahead > 0) {
                    p[k] += this.back.x * ahead * firm; p[k + 2] += this.back.z * ahead * firm;
                    q[k] += (p[k] - q[k]) * firm * 0.5; q[k + 2] += (p[k + 2] - q[k + 2]) * firm * 0.5;
                }
            }
            // No point may be further from where it hangs than the cloth between them is long.
            if (it === 0) for (let i = cols; i < n; i++) {
                const k = i * 3, c = (i % cols) * 3;
                const most = reach * Math.floor(i / cols) * 1.02;
                const dx = p[k] - p[c], dy = p[k + 1] - p[c + 1], dz = p[k + 2] - p[c + 2];
                const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
                if (d > most) { const f = most / d; p[k] = p[c] + dx * f; p[k + 1] = p[c + 1] + dy * f; p[k + 2] = p[c + 2] + dz * f; }
            }
            if (it % 2 === 0 && it < ITERATIONS - 1) continue;
            for (let i = cols; i < n; i++) {
                const k = i * 3;
                for (const { A, B, r0, r1 } of body) {
                    const ax = B.x - A.x, ay = B.y - A.y, az = B.z - A.z;
                    const px = p[k] - A.x, py = p[k + 1] - A.y, pz = p[k + 2] - A.z;
                    const s = clamp01((px * ax + py * ay + pz * az) / (ax * ax + ay * ay + az * az || 1));
                    const dx = px - ax * s, dy = py - ay * s, dz = pz - az * s;
                    const r = r0 + (r1 - r0) * s;
                    const d2 = dx * dx + dy * dy + dz * dz;
                    if (d2 >= r * r || d2 < 1e-8) continue;
                    const d = Math.sqrt(d2);
                    const f = (r - d) / d;
                    p[k] += dx * f; p[k + 1] += dy * f; p[k + 2] += dz * f;
                    // it rubs along the body rather than sliding off it
                    q[k] += (p[k] - q[k]) * 0.12; q[k + 1] += (p[k + 1] - q[k + 1]) * 0.12; q[k + 2] += (p[k + 2] - q[k + 2]) * 0.12;
                }
                if (p[k + 1] < this.floorY + 0.02) {
                    p[k + 1] = this.floorY + 0.02;
                    q[k] += (p[k] - q[k]) * 0.5;
                    q[k + 2] += (p[k + 2] - q[k + 2]) * 0.5;
                }
            }
        }
    }

    /** Lay the smooth surface through the points. */
    draw() {
        const { p, mid, cols, rows, outCols, outRows, weave } = this;
        for (let r = 0; r < rows; r++) for (let c = 0; c < outCols; c++) {
            const i = Math.min(cols - 1, Math.floor(c / FINE));
            const w = weave[c - i * FINE] || weave[0];
            const o = (r * outCols + c) * 3;
            for (let a = 0; a < 3; a++) {
                let s = 0;
                for (let k = 0; k < 4; k++) s += w[k] * p[(r * cols + Math.max(0, Math.min(cols - 1, i + k - 1))) * 3 + a];
                mid[o + a] = s;
            }
        }
        const pos = this.geo.attributes.position.array;
        const nrm = this.geo.attributes.normal.array;
        for (let r = 0; r < outRows; r++) {
            const i = Math.min(rows - 1, Math.floor(r / FINE));
            const w = weave[r - i * FINE] || weave[0];
            for (let c = 0; c < outCols; c++) {
                const o = (r * outCols + c) * 3;
                for (let a = 0; a < 3; a++) {
                    let s = 0;
                    for (let k = 0; k < 4; k++) s += w[k] * mid[(Math.max(0, Math.min(rows - 1, i + k - 1)) * outCols + c) * 3 + a];
                    pos[o + a] = s;
                }
            }
        }
        for (let r = 0; r < outRows; r++) for (let c = 0; c < outCols; c++) {
            const l = (r * outCols + Math.max(0, c - 1)) * 3, R = (r * outCols + Math.min(outCols - 1, c + 1)) * 3;
            const u = (Math.max(0, r - 1) * outCols + c) * 3, d = (Math.min(outRows - 1, r + 1) * outCols + c) * 3;
            const ax = pos[R] - pos[l], ay = pos[R + 1] - pos[l + 1], az = pos[R + 2] - pos[l + 2];
            const bx = pos[d] - pos[u], by = pos[d + 1] - pos[u + 1], bz = pos[d + 2] - pos[u + 2];
            const nx = az * by - ay * bz, ny = ax * bz - az * bx, nz = ay * bx - ax * by;      // out, away from the wearer
            const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
            const o = (r * outCols + c) * 3;
            nrm[o] = nx / len; nrm[o + 1] = ny / len; nrm[o + 2] = nz / len;
        }
        this.geo.attributes.position.needsUpdate = true;
        this.geo.attributes.normal.needsUpdate = true;
    }
}

// =============================================================================
// The cloth itself
// =============================================================================

let weaveBump = null;
/** Woven wool with soft creases, as relief. */
export function clothBump() {
    if (weaveBump) return weaveBump;
    const s = 256;
    const c = document.createElement('canvas');
    c.width = c.height = s;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(s, s);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
        const over = ((x >> 1) + (y >> 1)) % 2 ? 22 : -22;
        const crease = 26 * Math.sin((x / s) * Math.PI * 4 + 1.6 * Math.sin((y / s) * Math.PI * 2)) + 12 * Math.sin((x / s) * Math.PI * 10 + 2.2 * Math.sin((y / s) * Math.PI * 4 + 1));
        const v = 128 + over + crease;
        const k = (y * s + x) * 4;
        img.data[k] = img.data[k + 1] = img.data[k + 2] = v;
        img.data[k + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    weaveBump = new THREE.CanvasTexture(c);
    weaveBump.wrapS = weaveBump.wrapT = THREE.RepeatWrapping;
    weaveBump.anisotropy = 4;
    return weaveBump;
}

/**
 * The two faces of a cloak.
 * @param {object} o hex: the cloth; trim: the woven border; lining: its inside; rag: 0-1, how torn the hem is
 */
export function cloakCloth({ hex = 0x222222, trim = 0xb8862e, lining = 0x401018, rag = 0, seed = 5, roughness = 0.86, ember = null } = {}) {
    const s = 512;
    const c = document.createElement('canvas');
    c.width = c.height = s;
    const ctx = c.getContext('2d');
    const css = (h, k = 1) => `#${new THREE.Color(h).multiplyScalar(k).getHexString()}`;
    let n = seed;
    const rnd = () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
    rnd(); rnd();
    const g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, css(hex, 1.1));
    g.addColorStop(0.6, css(hex));
    g.addColorStop(1, css(hex, 0.66));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    // Wear and weather, heavier toward the hem
    for (let i = 0; i < 90; i++) {
        const x = rnd() * s, y = s * Math.sqrt(rnd()), r = 18 + rnd() * 70;
        const tone = rnd() < 0.6 ? '0,0,0' : '190,170,140';
        const spot = ctx.createRadialGradient(x, y, 0, x, y, r);
        spot.addColorStop(0, `rgba(${tone},${0.03 + rnd() * 0.07})`);
        spot.addColorStop(1, `rgba(${tone},0)`);
        ctx.fillStyle = spot;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // ...and the threads showing here and there
    for (let i = 0; i < 260; i++) {
        ctx.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,240,220'},${0.02 + rnd() * 0.05})`;
        if (rnd() < 0.5) ctx.fillRect(rnd() * s, rnd() * s, 1, 12 + rnd() * 60);
        else ctx.fillRect(rnd() * s, rnd() * s, 12 + rnd() * 60, 1);
    }
    // Border: two lines with a row of points between them, down both sides and along the hem
    if (trim !== null) {
        ctx.strokeStyle = css(trim);
        ctx.fillStyle = css(trim);
        for (const [inset, w] of [[10, 5], [34, 3.5]]) {
            ctx.lineWidth = w;
            ctx.beginPath();
            ctx.moveTo(inset, 0); ctx.lineTo(inset, s - inset); ctx.lineTo(s - inset, s - inset); ctx.lineTo(s - inset, 0);
            ctx.stroke();
        }
        const tooth = (x, y, dx, dy) => { ctx.beginPath(); ctx.moveTo(x - dy * 5.5, y - dx * 5.5); ctx.lineTo(x + dx * 14, y + dy * 14); ctx.lineTo(x + dy * 5.5, y + dx * 5.5); ctx.fill(); };
        for (let k = 0; k < 34; k++) { const y = 12 + k * 14; if (y < s - 40) { tooth(14, y, 1, 0); tooth(s - 14, y, -1, 0); } }
        for (let k = 0; k < 32; k++) tooth(40 + k * 14, s - 14, 0, -1);
    }
    let glow = null;
    if (rag > 0) {
        const torn = new Path2D();
        torn.moveTo(0, s + 2);
        let x = 0;
        while (x < s) {
            const w = 10 + rnd() * 34;
            const deep = s * rag * (0.03 + 0.2 * rnd() * rnd());
            torn.lineTo(x + w * 0.5, s - deep);
            torn.lineTo(x + w * (0.8 + rnd() * 0.2), s - deep * 0.15 * rnd());
            x += w;
        }
        torn.lineTo(s, s + 2);
        const holes = [];
        // Holes worn into old cloth; one that is burning is eaten from the hem only.
        for (let i = 0; i < 7 * rag && ember === null; i++) {
            const hole = new Path2D();
            hole.ellipse(s * (0.12 + rnd() * 0.76), s * (0.5 + rnd() * 0.38), 2 + rnd() * 8, 6 + rnd() * 20, (rnd() - 0.5) * 0.6, 0, Math.PI * 2);
            holes.push(hole);
        }
        if (ember !== null) {
            // Burnt rather than torn: charred round every edge, and the edge itself still alight
            ctx.lineJoin = 'round';
            for (const [w, a] of [[90, 0.2], [52, 0.35], [26, 0.6]]) { ctx.strokeStyle = `rgba(6,3,2,${a})`; ctx.lineWidth = w; ctx.stroke(torn); }
            const e = document.createElement('canvas');
            e.width = e.height = s;
            const fire = e.getContext('2d');
            fire.fillStyle = '#000';
            fire.fillRect(0, 0, s, s);
            fire.globalCompositeOperation = 'lighter';
            fire.lineJoin = 'round';
            for (const [w, k] of [[30, 0.05], [13, 0.14], [6, 0.4], [2.6, 1]]) { fire.strokeStyle = css(ember, k); fire.lineWidth = w; fire.stroke(torn); }
            // It has gone out here and there, and sparks still crawl in the weave.
            fire.globalCompositeOperation = 'multiply';
            for (let i = 0; i < 26; i++) {
                const cx = rnd() * s, cy = s * (0.72 + rnd() * 0.28), r = 14 + rnd() * 34;
                const cold = fire.createRadialGradient(cx, cy, 0, cx, cy, r);
                cold.addColorStop(0, 'rgba(20,8,6,0.9)');
                cold.addColorStop(1, 'rgba(20,8,6,0)');
                fire.fillStyle = cold;
                fire.fillRect(cx - r, cy - r, r * 2, r * 2);
            }
            fire.globalCompositeOperation = 'lighter';
            for (let i = 0; i < 90; i++) {
                const y = s * (1 - 0.34 * rnd() * rnd());
                fire.fillStyle = css(ember, 0.25 + rnd() * 0.75);
                fire.fillRect(rnd() * s, y, 1 + rnd() * 2, 1 + rnd() * 2);
            }
            glow = new THREE.CanvasTexture(e);
            glow.flipY = false;
            glow.colorSpace = THREE.SRGBColorSpace;
            glow.anisotropy = 8;
        }
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = '#000';
        ctx.fill(torn);
        for (const hole of holes) ctx.fill(hole);
        ctx.globalCompositeOperation = 'source-over';
    }
    const map = new THREE.CanvasTexture(c);
    map.flipY = false;                  // v runs from the shoulders down
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const bump = clothBump().clone();
    bump.repeat.set(3, 3);
    bump.needsUpdate = true;
    const face = (extra) => {
        const m = new THREE.MeshStandardMaterial({ roughness, metalness: 0.02, bumpMap: bump, bumpScale: 1.1, map, alphaTest: rag > 0 ? 0.5 : 0, ...extra });
        m.envMapIntensity = 0.7;
        if (glow) { m.emissive.set(0xffffff); m.emissiveMap = glow; }
        return m;
    };
    const back = face({});
    // The lining is the same cut of cloth in a plain colour of its own.
    if (lining !== null) {
        const plain = new THREE.Color(lining).getHexString();
        back.onBeforeCompile = (shader) => {
            applyAtmosphereUniforms(shader);
            shader.uniforms.uLining = { value: new THREE.Color(`#${plain}`) };
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', '#include <common>\nuniform vec3 uLining;')
                .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = uLining;');
        };
        back.customProgramCacheKey = () => 'cloakLining';
    }
    return { outer: face({}), lining: back };
}
