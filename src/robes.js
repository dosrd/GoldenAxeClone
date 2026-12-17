import * as THREE from 'three';
import { MixamoAnimRetargeter } from './animRetarget.js';

/**
 * Robes, belts and headscarves for the people of Ziklag.
 *
 * The villagers' bodies were made for a modern street. This cuts each of them a tunic, sleeves and a scarf
 * to his own measure: the body is measured slice by slice as it was modelled (arms held out), the cloth is
 * laid round it a little way off, and it takes its bone weights from the body beneath. So it walks, runs and
 * kneels with him and needs nothing done to it from one frame to the next.
 *
 * A cut is measured once for each body and shared by everyone who wears it; only the dye is a person's own.
 * Lengths are in hip heights: 1 is from the ground to the hips.
 */

const AROUND = 88;              // points round the body
const TAU = Math.PI * 2;
const plain = (name) => MixamoAnimRetargeter.normalizeBoneName(name);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (a, b, v) => {
    const t = clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------
// The body, as it was modelled
// ---------------------------------------------------------------------------
const bodies = new WeakMap();   // the body's geometry -> its measurements

function zoneOf(bone) {
    for (let b = bone; b && b.isBone; b = b.parent) {
        const n = plain(b.name);
        if (/hand/.test(n)) return 'hand';
        if (/arm$/.test(n)) return 'arm';
        if (/shoulder|spine|hips/.test(n)) return 'torso';
        if (/neck/.test(n)) return 'neck';
        if (/head/.test(n)) return 'head';
        if (/foot|toe/.test(n)) return 'foot';
        if (/leg$/.test(n)) return 'leg';
    }
    return 'torso';
}

function measure(model) {
    const skins = [];
    model.traverse((o) => { if (o.isSkinnedMesh && !o.userData.robe) skins.push(o); });
    const main = skins.reduce((a, b) => (b.geometry.attributes.position.count > a.geometry.attributes.position.count ? b : a));
    const known = bodies.get(main.geometry);
    if (known) return { body: known, main };

    const bones = main.skeleton.bones;
    const index = new Map();
    bones.forEach((b, i) => { if (!index.has(plain(b.name))) index.set(plain(b.name), i); });
    const joint = (n) => new THREE.Vector3().setFromMatrixPosition(main.skeleton.boneInverses[index.get(n)].clone().invert());
    const body = { index, unit: joint('hips').y, joint: {}, zones: { torso: [], arm: [], leg: [], neck: [], head: [], hand: [], foot: [] }, cuts: new Map() };
    for (const n of ['hips', 'spine', 'spine1', 'spine2', 'neck', 'head', 'leftarm', 'rightarm', 'leftforearm', 'rightforearm', 'lefthand', 'righthand', 'leftupleg', 'leftleg', 'leftfoot']) {
        if (index.has(n)) body.joint[n] = joint(n);
    }
    const v = new THREE.Vector3();
    for (const skin of skins) {
        const { position, skinIndex, skinWeight } = skin.geometry.attributes;
        const to = skin.skeleton.bones.map((b) => index.get(plain(b.name)) ?? 0);
        const zone = skin.skeleton.bones.map(zoneOf);
        const step = Math.max(1, Math.floor(position.count / 5000));
        for (let i = 0; i < position.count; i += step) {
            v.fromBufferAttribute(position, i).applyMatrix4(skin.bindMatrix);
            const w = [];
            let most = 0;
            for (let k = 0; k < 4; k++) {
                const weight = skinWeight.getComponent(i, k);
                if (weight <= 0.01) continue;
                const bone = skinIndex.getComponent(i, k);
                w.push([to[bone], weight]);
                if (weight > (most ? most[1] : 0)) most = [bone, weight];
            }
            if (most) body.zones[zone[most[0]]].push({ x: v.x, y: v.y, z: v.z, w });
        }
    }
    bodies.set(main.geometry, body);
    return { body, main };
}

const SIN = Array.from({ length: AROUND }, (_, i) => Math.sin((i / AROUND) * TAU));
const COS = Array.from({ length: AROUND }, (_, i) => Math.cos((i / AROUND) * TAU));

/** How far a cord drawn tight round these points lies from the axis at (0, cz), in every direction. */
function girth(points, cz, test) {
    const far = new Float32Array(AROUND);
    let n = 0;
    for (const p of points) {
        if (!test(p)) continue;
        n++;
        for (let i = 0; i < AROUND; i++) far[i] = Math.max(far[i], p.x * SIN[i] + (p.z - cz) * COS[i]);
    }
    if (n < 3) return null;
    const r = new Float32Array(AROUND);
    for (let i = 0; i < AROUND; i++) {
        let least = Infinity;
        for (let d = -20; d <= 20; d++) {
            const j = (i + d + AROUND) % AROUND;
            least = Math.min(least, Math.max(far[j], 1e-4) / Math.cos((d / AROUND) * TAU));
        }
        r[i] = least;
    }
    return r;
}

/** The weights of the body's own skin at the nearest points. */
function skinNear(points, x, y, z, n = 3) {
    const best = [];
    for (const p of points) {
        const d = (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2;
        if (best.length < n) best.push([d, p]);
        else if (d < best[n - 1][0]) best[n - 1] = [d, p];
        else continue;
        best.sort((a, b) => a[0] - b[0]);
    }
    const sum = new Map();
    for (const [d, p] of best) for (const [bone, w] of p.w) sum.set(bone, (sum.get(bone) || 0) + w / (d + 1e-5));
    return [...sum];
}

// ---------------------------------------------------------------------------
// Cutting the cloth
// ---------------------------------------------------------------------------
/** A garment under construction: sheets of points, each with its weights and what part of the dress it is. */
class Cloth {
    constructor() {
        this.pos = [];
        this.uv = [];
        this.skin = [];
        this.part = [];         // 0 tunic, 1 belt, 2 scarf, 3 band, 4 mantle
        this.trim = [];         // 0-1: how much of the border colour is woven in here
        this.shade = [];        // folds lie in their own shadow
        this.index = [];
        this.seams = [];
    }

    /**
     * `rows` rows of `cols` points; `at(r, c)` gives { x, y, z, u, v, skin, trim, shade }. In a tube the last
     * column lies on the first.
     */
    sheet(rows, cols, tube, part, at) {
        const base = this.part.length;
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const p = at(r, c);
                this.pos.push(p.x, p.y, p.z);
                this.uv.push(p.u, p.v);
                this.skin.push(p.skin);
                this.part.push(part);
                this.trim.push(p.trim || 0);
                this.shade.push(p.shade ?? 1);
            }
            if (tube) this.seams.push([base + r * cols, base + r * cols + cols - 1]);
        }
        for (let r = 0; r + 1 < rows; r++) {
            for (let c = 0; c + 1 < cols; c++) {
                const a = base + r * cols + c;
                this.index.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
            }
        }
    }

    finish() {
        const n = this.part.length;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
        const bones = new Uint16Array(n * 4);
        const weights = new Float32Array(n * 4);
        this.skin.forEach((list, i) => {
            const top = [...list].sort((a, b) => b[1] - a[1]).slice(0, 4);
            const all = top.reduce((s, w) => s + w[1], 0) || 1;
            top.forEach(([bone, w], k) => {
                bones[i * 4 + k] = bone;
                weights[i * 4 + k] = w / all;
            });
        });
        geo.setAttribute('skinIndex', new THREE.BufferAttribute(bones, 4));
        geo.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4));
        geo.setIndex(this.index);
        geo.computeVertexNormals();
        // Let the light run across the seam of a tube.
        const nrm = geo.attributes.normal;
        const m = new THREE.Vector3();
        const o = new THREE.Vector3();
        for (const [i, j] of this.seams) {
            m.fromBufferAttribute(nrm, i).add(o.fromBufferAttribute(nrm, j)).normalize();
            nrm.setXYZ(i, m.x, m.y, m.z);
            nrm.setXYZ(j, m.x, m.y, m.z);
        }
        return { geo, part: this.part, trim: this.trim, shade: this.shade };
    }
}

const mixSkin = (lists) => {
    const sum = new Map();
    for (const [list, k] of lists) {
        const all = list.reduce((s, w) => s + w[1], 0) || 1;
        for (const [bone, w] of list) sum.set(bone, (sum.get(bone) || 0) + (w / all) * k);
    }
    return [...sum];
};

/**
 * @param {object} o hem: how high above the ground the tunic ends; sleeve: 0 at the shoulder to 1 at the wrist;
 *   scarf: null, 'open' (hanging free either side of the face, held by a band) or 'wrap' (drawn round the throat);
 *   mantle: null or how high above the ground an open overcoat ends; loose: how far the cloth stands off
 */
function cut(body, { hem = 0.12, sleeve = 0.9, scarf = null, mantle = null, loose = 1, brow = 0.56 } = {}) {
    const key = [hem, sleeve, scarf, mantle, loose, brow].join('|');
    if (body.cuts.has(key)) return body.cuts.get(key);
    const U = body.unit;
    const J = body.joint;
    const Z = body.zones;
    const bone = (n) => [body.index.get(n) ?? body.index.get('spine1') ?? 0, 1];
    const cloth = new Cloth();
    const pad = 0.022 * U * loose;

    const arm = J.leftarm;
    const reach = arm.distanceTo(J.leftforearm);
    const upper = Z.arm.filter((p) => Math.abs(p.x) > arm.x + reach * 0.15 && Math.abs(p.x) < arm.x + reach * 0.6);
    const armR = Math.max(0.035 * U, ...upper.map((p) => p.y - arm.y));
    const trunk = [...Z.torso, ...Z.arm.filter((p) => Math.abs(p.x) < arm.x + reach * 0.16)];
    const below = [...Z.torso, ...Z.leg];
    const yNeck = J.neck.y;
    const yPit = arm.y - armR - 0.03 * U;
    const yWaist = lerp(J.hips.y, yNeck, 0.2);
    const yHem = hem * U;
    const mid = (y) => (y > J.hips.y ? lerp(J.hips.z, J.neck.z, (y - J.hips.y) / (yNeck - J.hips.y)) : J.hips.z);

    const slab = (points, y, half) => girth(points, mid(y), (p) => Math.abs(p.y - y) < half);
    const add = (r, d) => r.map((v) => v + d);

    // Over the shoulders the cloth lies on whatever is highest there.
    const crown = [...Z.torso, ...Z.arm].filter((p) => p.y > yPit);
    const lies = (x, z, lo, hi) => {
        let top = -Infinity;
        const near = (0.055 * U) ** 2;
        for (const p of crown) if ((p.x - x) ** 2 + (p.z - z) ** 2 < near) top = Math.max(top, p.y);
        return clamp(top, lo, hi);
    };

    const chest = add(girth(trunk, mid(arm.y), (p) => p.y > yPit - 0.05 * U && p.y < arm.y + armR), pad);
    const collar = girth([...Z.neck, ...Z.torso], mid(yNeck), (p) => p.y > yNeck - 0.01 * U && p.y < yNeck + 0.06 * U) || chest.map((r) => r * 0.45);
    for (let i = 0; i < AROUND; i++) collar[i] = Math.min(collar[i] + pad * 0.6, chest[i] * 0.72);
    const waist = add(slab(below, yWaist, 0.05 * U), pad * 0.7);
    const hips = add(girth(below, mid(J.hips.y), (p) => p.y < yWaist && p.y > J.hips.y - 0.22 * U), pad);

    // Cloth that hangs falls into ridges with sharp valleys between them.
    const ridge = (x) => (2 / Math.PI) * Math.asin(Math.sin(x));
    const fold = Array.from({ length: AROUND }, (_, i) => {
        const a = (i / AROUND) * TAU;
        return 0.5 * ridge(a * 11 + 1.3) + 0.34 * ridge(a * 7 + 4.1) + 0.3 * Math.sin(a * 4 + 0.4);
    });
    const folds = (i, k) => k * fold[i % AROUND];

    // ---- the tunic, from the collar down -----------------------------------
    /** Rings of a garment that hangs from the shoulders: [{ y (a number, or one for each point), r, trim, v }]. */
    const hang = ({ out = 0, end = yHem, belt = true, flare = 0.16 }) => {
        const rings = [];
        const CAP = 7;
        for (let j = 0; j < CAP; j++) {
            const e = Math.pow(j / (CAP - 1), 0.85);
            const r = chest.map((c, i) => lerp(collar[i], c, e) + out);
            let y = r.map((v, i) => lies(v * SIN[i], mid(arm.y) + v * COS[i], yPit + 0.02 * U, yNeck + 0.035 * U) + pad * 0.8 + out);
            for (let s = 0; s < 3; s++) y = y.map((v, i) => (y[(i + AROUND - 1) % AROUND] + 2 * v + y[(i + 1) % AROUND]) / 4);
            rings.push({ y, r, trim: j === 0 ? 1 : 0 });
        }
        const drop = (n, y0, y1, fn) => { for (let j = 1; j <= n; j++) fn(j / n, lerp(y0, y1, j / n)); };
        const tight = belt ? waist : chest.map((c, i) => Math.max(c * 0.97, waist[i]));
        drop(6, yPit, yWaist + 0.035 * U, (t, y) => {
            const skin = slab(trunk, y, 0.045 * U);
            const puff = belt ? 0.022 * U * Math.sin(Math.PI * ease(0.35, 1, t)) : 0;
            rings.push({ y, r: chest.map((c, i) => Math.max(lerp(c, tight[i] + pad * 0.3, ease(0, 1, t)), skin ? skin[i] + pad : 0) + puff + folds(i, 0.009 * U * t) + out), trim: 0 });
        });
        if (belt) for (const y of [yWaist + 0.02 * U, yWaist - 0.02 * U]) rings.push({ y, r: waist.map((w) => w + out), trim: 0 });
        let held = belt ? hips : hips.map((h, i) => Math.max(h, chest[i]));
        // Stripes are woven in, with a clean edge: two rings lie close together wherever one begins or ends.
        const steps = [0.05, 0.13, 0.22, 0.32, 0.42, 0.52, 0.62, 0.71, 0.775, 0.78, 0.81, 0.815, 0.87, 0.875, 0.94, 1];
        for (const t of steps) {
            const y = lerp(yWaist - 0.03 * U, end, t);
            const skin = y > 0.1 * U ? slab(below, y, 0.05 * U) : null;
            const open = ease(0, 0.3, t);
            const r = held.map((h, i) => Math.max(lerp(tight[i] + pad * 0.6, h, open), skin ? skin[i] + pad : 0) + out);
            held = held.map((h, i) => Math.max(h, skin ? skin[i] + pad : 0));
            const woven = (t > 0.7775 && t < 0.8125) || t > 0.8725 ? 1 : 0;
            rings.push({ y, r: r.map((v, i) => v + flare * U * Math.pow(t, 1.2) * 0.4 + folds(i, U * (0.01 + 0.042 * t) * (0.5 + 0.5 * open))), trim: woven, skirt: t });
        }
        return rings;
    };

    /** What carries a point of a garment that hangs from the shoulders. */
    const carried = (x, y, z) => {
        const body1 = y > J.hips.y - 0.05 * U ? skinNear(trunk, x, y, z) : null;
        if (y > yWaist) return body1;
        const left = ease(-0.075 * U, 0.075 * U, x);
        const knee = J.leftleg.y;
        const thigh = ease(yWaist, J.hips.y - 0.22 * U, y);
        const shin = ease(knee + 0.14 * U, knee - 0.3 * U, y) * 0.72;
        const legs = [];
        for (const [side, k] of [['left', left], ['right', 1 - left]]) {
            if (k < 0.01) continue;
            legs.push([bone(`${side}upleg`)[0], k * (1 - shin)], [bone(`${side}leg`)[0], k * shin]);
        }
        return mixSkin([[body1 || [bone('hips')], 1 - thigh * 0.9], [legs, thigh * 0.9]]);
    };

    const lay = (rings, part, open = 0) => {
        const cols = AROUND + 1;
        cloth.sheet(rings.length, cols, !open, part, (row, c) => {
            const ring = rings[row];
            // An open coat parts in front, and wider toward the hem. A closed one is sewn up the back.
            const gap = open ? open * (0.55 + 0.6 * (row / rings.length)) : 0;
            const a = open ? gap + (c / (cols - 1)) * (TAU - 2 * gap) : Math.PI + (c / (cols - 1)) * TAU;
            const f = ((a / TAU) * AROUND) % AROUND;
            const i = Math.floor(f + 1e-6) % AROUND;
            const t = Math.max(0, f - i);
            const pick = (arr) => lerp(arr[i], arr[(i + 1) % AROUND], t);
            const r = pick(ring.r);
            const y = typeof ring.y === 'number' ? ring.y : pick(ring.y);
            const x = Math.sin(a) * r;
            const z = mid(Math.min(y, arm.y)) + Math.cos(a) * r;
            const edge = open && (c < 3 || c > cols - 4) ? 1 : 0;
            const valley = ring.skirt ? clamp(1 + pick(fold) * 0.3 * Math.min(1, ring.skirt * 1.6), 0.64, 1.14) : 1;
            return { x, y, z, u: (a / TAU) * 3, v: (y / U) * 1.7, skin: carried(x, y, z), trim: Math.max(ring.trim, edge), shade: valley * lerp(1, 0.86, ring.skirt || 0) };
        });
    };
    lay(hang({}), 0);
    // The belt: a band wound over the waist.
    cloth.sheet(6, AROUND + 1, true, 1, (row, c) => {
        const i = c % AROUND;
        const k = [0, 0.8, 1, 0.75, 1, 0][row];       // wound twice
        const r = waist[i] + pad * (0.3 + 0.8 * k);
        const y = yWaist + (0.5 - row / 5) * 0.09 * U;
        const x = SIN[i] * r;
        const z = mid(y) + COS[i] * r;
        return { x, y, z, u: (c / AROUND) * 6, v: row * 0.1, skin: skinNear(trunk, x, y, z), shade: 0.55 + 0.45 * k };
    });
    if (mantle !== null) lay(hang({ out: 0.026 * U, end: mantle * U, belt: false, flare: 0.1 }), 4, 0.42);

    // ---- sleeves -------------------------------------------------------------
    const ROUND = 20;
    const DOWN = [0.02, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.865, 0.87, 0.94, 1];
    for (const side of ['left', 'right']) {
        const s = J[`${side}arm`];
        const e = J[`${side}forearm`];
        const h = J[`${side}hand`];
        const L1 = s.distanceTo(e);
        const L = L1 + e.distanceTo(h);
        const mine = Z.arm.filter((p) => p.x * s.x > 0);
        const along = (t) => {
            const d = t * L;
            return d < L1 ? s.clone().lerp(e, d / L1) : e.clone().lerp(h, (d - L1) / (L - L1));
        };
        const thick = (t) => {
            const at = along(t);
            let r = 0;
            for (const p of mine) if (Math.abs(p.x - at.x) < 0.05 * U) r = Math.max(r, Math.hypot(p.y - at.y, p.z - at.z));
            return r || armR;
        };
        const widths = DOWN.map((t) => thick(t * sleeve));
        const carry = [...mine, ...Z.torso.filter((p) => p.x * s.x > 0 && p.y > yPit)];
        cloth.sheet(DOWN.length, ROUND + 1, true, mantle === null ? 0 : 4, (r, c) => {
            const t = DOWN[r];
            const at = along(t * sleeve);
            const a = (c / ROUND) * TAU;
            const bell = 0.06 * U * ease(0.3, 1, t) * loose;
            const R = Math.max(widths[r], lerp(armR * 1.1, 0, t)) + pad * 0.9 + bell + 0.009 * U * ridge(a * 5 + t * 5) * t;
            const x = at.x;
            const y = at.y + Math.cos(a) * R;
            const z = at.z + Math.sin(a) * R;
            return { x, y, z, u: (c / ROUND) * 1.5, v: t * 1.4, skin: skinNear(carry, x, at.y + Math.cos(a) * widths[r], at.z + Math.sin(a) * widths[r]), trim: t > 0.8675 ? 1 : 0, shade: 1 - 0.12 * t + 0.1 * ridge(a * 5 + t * 5) * t };
        });
    }

    // ---- the scarf -----------------------------------------------------------
    if (scarf) {
        const closed = scarf === 'wrap';
        const skull = [...Z.head, ...Z.neck];
        const base = J.head.y;
        const top = Math.max(...Z.head.map((p) => p.y));
        const tall = top - base;
        const yBrow = base + tall * brow;
        const up = Z.head.filter((p) => p.y > yBrow).map((p) => p.z);
        const hz = (Math.min(...up) + Math.max(...up)) / 2;       // the middle of the skull, front to back
        const off = pad * 0.75;
        const round = (y, half) => girth(skull, hz, (p) => Math.abs(p.y - y) < half);
        const rim = add(round(yBrow, tall * 0.09), off);
        const chin = base - tall * 0.1;
        const yEnd = closed ? yPit + 0.03 * U : yPit - 0.06 * U;
        const over = mantle === null ? 0 : 0.026 * U;
        const COLS = 57;
        const CROWN = 8;
        const rows = [];
        for (let j = 0; j < CROWN; j++) {
            const a = (j / CROWN) * Math.PI / 2;
            const y = yBrow + (top + off * 1.3 - yBrow) * Math.cos(a);
            const skin = j > 1 ? round(y, tall * 0.06) : null;
            rows.push({ y, gap: 0, v: j * 0.1, r: rim.map((w, i) => (j ? Math.max(w * Math.sin(a), skin ? skin[i] + off : 0) : 1e-3)) });
        }
        // The edge of the cloth runs in an oval round the face: over the brow, down the cheeks, and under the
        // chin if the scarf is wrapped; otherwise both ends hang free in front.
        const FALL = 18;
        for (let j = 0; j <= FALL; j++) {
            const t = j / FALL;
            const y = lerp(yBrow, yEnd, t * (0.75 + 0.25 * t));
            const skin = round(y, tall * 0.07);
            const down = ease(base + tall * 0.02, lerp(base, yEnd, 0.62), y);
            let gap = j ? 0.42 + 0.58 * Math.sqrt(ease(yBrow + 0.001, yBrow - tall * 0.42, y)) : 0;
            // Wrapped, the ends cross under the chin, the one over the other.
            if (closed) gap = lerp(gap, lerp(-0.42, -0.06, ease(chin - tall * 0.12, yEnd, y)), ease(base + tall * 0.06, chin - tall * 0.1, y));
            else gap = lerp(gap, 0.5, ease(chin, yEnd, y));
            const r = rim.map((w, i) => {
                const side = Math.abs(SIN[i]);
                const wide = (chest[i] + over + 0.02 * U) * lerp(1, 0.64, side ** 2);       // short of the joint, which moves
                return lerp(Math.max(w * lerp(1, closed ? 0.8 : 0.95, t), skin ? skin[i] + off : 0), wide, down) + (0.02 * down + 0.006 * Math.min(1, t * 5)) * U * (0.6 * ridge(i / AROUND * TAU * 9 + 1) + 0.4 * ridge(i / AROUND * TAU * 5));
            });
            rows.push({ y, gap, r, down, v: 0.8 + t * 1.6, trim: t > 0.86 && t < 0.93 ? 1 : 0 });
            // The edge lies straight across the brow before it turns down.
            if (!j) rows.push({ ...rows[rows.length - 1], y: y - 0.004 * U, gap: 0.42 });
        }
        // Where each point of it comes to lie
        const at = rows.map((row) => Array.from({ length: COLS }, (_, c) => {
            const a = row.gap + (c / (COLS - 1)) * (TAU - 2 * row.gap);
            const f = ((a / TAU + 1) * AROUND) % AROUND;
            const i = Math.floor(f);
            const r = lerp(row.r[i], row.r[(i + 1) % AROUND], f - i) + (row.gap < 0 ? 0.016 * U * ease(TAU - 0.7, TAU - 0.25, a) : 0);
            return new THREE.Vector3(Math.sin(a) * r, row.y, lerp(hz, mid(arm.y), row.down || 0) + Math.cos(a) * r);
        }));
        const rest = () => {
            for (const row of at.slice(CROWN)) for (const p of row) {
                if (p.y < base) p.y = Math.max(p.y, lies(p.x, p.z, -1e3, yNeck + 0.03 * U) + pad * 0.8 + over * 1.5 + 0.026 * U);
            }
        };
        rest();
        for (let pass = 0; pass < 4; pass++) {
            for (let j = CROWN + 1; j < at.length; j++) {
                if (rows[j].y > base) continue;
                const was = at[j].map((p) => p.clone());
                for (let c = 1; c + 1 < COLS; c++) {
                    const next = at[j + 1] ? at[j + 1][c] : was[c];
                    at[j][c].set(0, 0, 0).add(was[c - 1]).add(was[c + 1]).add(at[j - 1][c]).add(next).multiplyScalar(0.125).addScaledVector(was[c], 0.5);
                }
            }
            rest();
        }
        const onHead = (y) => {
            const k = ease(yNeck, base + tall * 0.1, y);
            return [[bone('head')[0], k], [bone('neck')[0], (1 - k) * 0.35], [bone('spine2')[0], (1 - k) * 0.65]].filter((w) => w[1] > 0.01);
        };
        cloth.sheet(rows.length, COLS, false, 2, (row, c) => {
            const p = at[row][c];
            const a = (c / (COLS - 1)) * TAU;
            const { down = 0, v, trim = 0 } = rows[row];
            return { x: p.x, y: p.y, z: p.z, u: (a / TAU) * 2, v, skin: onHead(p.y), trim, shade: 1 + 0.16 * down * ridge(a * 9 + 1) };
        });
        const first = cloth.part.length - rows.length * COLS;
        rows.forEach((row, j) => { if (row.gap === 0) cloth.seams.push([first + j * COLS, first + j * COLS + COLS - 1]); });
        if (!closed) {
            cloth.sheet(6, AROUND + 1, true, 3, (row, c) => {
                const i = c % AROUND;
                const k = [0, 0.9, 0.7, 0.7, 0.9, 0][row];      // a cord, twice round
                const r = rim[i] + (0.002 + 0.016 * k) * U;
                const y = yBrow + (0.5 - row / 5) * 0.055 * U + 0.018 * U;
                return { x: SIN[i] * r, y, z: hz + COS[i] * r, u: (c / AROUND) * 8, v: row * 0.2, skin: onHead(y), shade: 0.5 + 0.5 * k };
            });
        }
    }
    const made = cloth.finish();
    body.cuts.set(key, made);
    return made;
}

// ---------------------------------------------------------------------------
// The wearer
// ---------------------------------------------------------------------------
let wool = null;
/** Homespun: soft creases and uneven thread, as relief. */
function woolMaterial() {
    if (!wool) {
        const n = 256;
        const c = document.createElement('canvas');
        c.width = c.height = n;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, n, n);
        let seed = 77;
        const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        for (let i = 0; i < 900; i++) {
            const light = rnd() < 0.5;
            ctx.fillStyle = `rgba(${light ? '255,255,255' : '0,0,0'},${0.03 + rnd() * 0.06})`;
            const x = rnd() * n;
            const y = rnd() * n;
            const l = 20 + rnd() * 90;
            for (const dx of [0, -n]) for (const dy of [0, -n]) {
                if (i % 2) ctx.fillRect(x + dx, y + dy, 1.6, l);
                else ctx.fillRect(x + dx, y + dy, l, 1.6);
            }
        }
        const bump = new THREE.CanvasTexture(c);
        bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
        bump.repeat.set(2, 2);
        bump.anisotropy = 4;
        wool = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.97, metalness: 0, side: THREE.DoubleSide, bumpMap: bump, bumpScale: 1.1, envMapIntensity: 0.55 });
    }
    return wool;
}

/**
 * Dress somebody.
 * @param {Fighter3D} f
 * @param {object} dress the cut (see `cut`) and the dyes: cloth, belt, trim, veil (the scarf), band, over (the mantle)
 * @returns {THREE.SkinnedMesh} the dress, already on
 */
export function robe(f, { cloth = 0x9c8462, belt = 0x4a2f1e, trim = 0x6e3426, veil = 0xc8b48e, band = 0x2c2018, over = 0x5a4632, ...shape } = {}) {
    const { body, main } = measure(f.model);
    const { geo, part, trim: border, shade } = cut(body, shape);
    const own = new THREE.BufferGeometry();
    for (const k of Object.keys(geo.attributes)) own.setAttribute(k, geo.attributes[k]);
    own.setIndex(geo.index);
    const dyes = [cloth, belt, veil, band, over].map((h) => new THREE.Color(h));
    const edge = new THREE.Color(trim);
    const colour = new Float32Array(part.length * 3);
    const c = new THREE.Color();
    for (let i = 0; i < part.length; i++) {
        c.copy(dyes[part[i]]).lerp(edge, border[i] * 0.85).multiplyScalar(shade[i]);
        c.toArray(colour, i * 3);
    }
    own.setAttribute('color', new THREE.BufferAttribute(colour, 3));
    const mesh = new THREE.SkinnedMesh(own, woolMaterial());
    mesh.userData.robe = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    main.parent.add(mesh);
    mesh.bind(main.skeleton, new THREE.Matrix4());
    f.robe = mesh;
    return mesh;
}
