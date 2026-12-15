import * as THREE from 'three';
import { MixamoAnimRetargeter } from './animRetarget.js';
import { makeFlame, firePalette, fireClock } from './fireFx.js';
import { Drape, cloakCloth, clothBump } from './drape.js';
import {
    surface, capFn, sleeveFn, hoopFn, trunkRing, lookup, PlateSet, harnessTextures, shoulderPivot, forgeKnightHarness,
    SHOULDER, UPPER_ARM, FOREARM, SHIN,
} from './knightArmor.js';
import {
    forgeKit, buildFirebrand, buildReaverAxe, buildGlaive, buildBeaconMaul, buildFireWhip, buildChainFlail, buildBarrowBlade, buildHeadsmanAxe, buildRuin,
} from './bossArms.js';

/**
 * The warlords: one strong body (Warlord.glb), made into different men.
 *
 * Each man has his own skin (painted once onto the body's texture), his own head (beard, helm, crown) and
 * his own harness. Gear is authored in the model's bind pose in gear units (1 = hip height, +X the man's
 * left, +Y up, +Z out of the chest), as in knightArmor.js, and comes in two kinds:
 *   rigid    rides one bone (or the half-turning shoulder pivot)
 *   skinned  takes its weights from the skin under it, so leather and straps bend with the body
 * Shapes are built once for each man and shared by every copy of him; materials are his own.
 */

const TAU = Math.PI * 2;
const D2R = Math.PI / 180;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (e0, e1, x) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));

/** A repeatable run of random numbers, so a man looks the same every time he is built. */
function dice(seed = 7) {
    return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
}

// =============================================================================
// The body the gear is cut to
// =============================================================================

class Fitting {
    constructor(modelRoot) {
        this.body = null;
        modelRoot.traverse((o) => {
            if (!this.body && o.isSkinnedMesh && !Array.isArray(o.material) && /body_mat/i.test(o.material.name || '')) this.body = o;
        });
        // A generated figure is all one piece.
        if (!this.body) modelRoot.traverse((o) => { if (!this.body && o.isSkinnedMesh) this.body = o; });
        this.skel = this.body.skeleton;
        this.index = new Map();
        this.skel.bones.forEach((b, i) => this.index.set(MixamoAnimRetargeter.normalizeBoneName(b.name), i));
        const hips = new THREE.Matrix4().copy(this.skel.boneInverses[this.index.get('hips')]).invert();
        this.S = Math.max(Math.abs(hips.elements[13]), Math.abs(hips.elements[14]));
        this.cells = null;
    }

    /** The skin points nearest to a place (gear units), nearest first. */
    near(x, y, z, count = 5) {
        const geo = this.body.geometry;
        const pos = geo.attributes.position;
        const C = 0.07;
        const key = (a, b, c) => a * 73856093 + b * 19349663 + c * 83492791;
        if (!this.cells) {
            this.cells = new Map();
            for (let i = 0; i < pos.count; i++) {
                const k = key(Math.floor(pos.getX(i) / this.S / C), Math.floor(pos.getY(i) / this.S / C), Math.floor(pos.getZ(i) / this.S / C));
                if (!this.cells.has(k)) this.cells.set(k, []);
                this.cells.get(k).push(i);
            }
        }
        const cx = Math.floor(x / C), cy = Math.floor(y / C), cz = Math.floor(z / C);
        for (let reach = 1; reach < 9; reach += 2) {
            const found = [];
            for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) for (let c = -reach; c <= reach; c++) {
                const cell = this.cells.get(key(cx + a, cy + b, cz + c));
                if (!cell) continue;
                for (const i of cell) {
                    const d = (pos.getX(i) / this.S - x) ** 2 + (pos.getY(i) / this.S - y) ** 2 + (pos.getZ(i) / this.S - z) ** 2;
                    found.push([d, i]);
                }
            }
            if (found.length >= count) return found.sort((a, b) => a[0] - b[0]).slice(0, count);
        }
        return [];
    }
}

/** Collects the parts of one man's outfit. Materials are named here and made for each fighter later. */
class Tailor {
    constructor(fit, kit) {
        this.fit = fit;
        this.kit = kit;
        this.parts = [];
    }

    set() { return new PlateSet(this.kit.tube); }

    /** Fix a set of plates to a bone. `side` hangs it on that shoulder's half-turning pivot instead. */
    on(bone, set, { mirror = false, side = null } = {}) {
        for (const m of set.build(mirror).children) this.parts.push({ bone, geo: m.geometry, mat: m.material, side });
        return this;
    }

    /** The same for both sides: the left is authored, the right is its mirror. */
    both(limb, set, shoulder = false) {
        this.on(`left${limb}`, set, { side: shoulder ? 'left' : null });
        return this.on(`right${limb}`, set, { mirror: true, side: shoulder ? 'right' : null });
    }

    /**
     * Lay a surface on the body: every point is moved to stand `pad` off the skin (or, with `least`, only
     * those that are closer than that), along the skin's own direction there.
     */
    hug(geo, pad, { least = false, passes = 2 } = {}) {
        const pos = geo.attributes.position;
        const { body, S } = this.fit;
        const bp = body.geometry.attributes.position, bn = body.geometry.attributes.normal;
        for (let pass = 0; pass < passes; pass++) for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
            let nx = 0, ny = 0, nz = 0, off = 0, sum = 0;
            for (const [d2, k] of this.fit.near(x, y, z, 6)) {
                const w = 1 / (d2 + 1e-5);
                const ax = bn.getX(k), ay = bn.getY(k), az = bn.getZ(k);
                off += w * ((x - bp.getX(k) / S) * ax + (y - bp.getY(k) / S) * ay + (z - bp.getZ(k) / S) * az);
                nx += ax * w; ny += ay * w; nz += az * w;
                sum += w;
            }
            if (!sum) continue;
            const want = typeof pad === 'function' ? pad(i, x, y, z) : pad;
            const move = want - off / sum;
            if (least && move <= 0) continue;
            const l = Math.hypot(nx, ny, nz) || 1;
            pos.setXYZ(i, x + (nx / l) * move, y + (ny / l) * move, z + (nz / l) * move);
        }
        geo.computeVertexNormals();
        return geo;
    }

    /** Which bones move the skin at a place, as [bone index, share] pairs. */
    weights(x, y, z) {
        const { skinIndex: bi, skinWeight: bw } = this.fit.body.geometry.attributes;
        const sum = new Map();
        for (const [d2, k] of this.fit.near(x, y, z, 4)) {
            const w = 1 / (d2 + 1e-4);
            for (let c = 0; c < 4; c++) { const b = bi.getComponent(k, c), v = bw.getComponent(k, c) * w; if (v > 0) sum.set(b, (sum.get(b) || 0) + v); }
        }
        return [...sum.entries()];
    }

    /** Add a part that bends with the body. `weigh(x, y, z, i)` gives [bone, share] pairs (a bone by name or index); left out, the skin's weights are taken. */
    skinned(geo, mat, weigh = null) {
        const { S, index } = this.fit;
        const g = geo.clone();
        const pos = g.attributes.position;
        const n = pos.count;
        const SI = new Uint16Array(n * 4), SW = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) {
            const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
            let top = weigh ? weigh(x, y, z, i).map(([b, w]) => [typeof b === 'string' ? index.get(b) : b, w]) : this.weights(x, y, z);
            top = top.filter(([, w]) => w > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
            const total = top.reduce((a, [, w]) => a + w, 0) || 1;
            top.forEach(([b, w], c) => { SI[i * 4 + c] = b; SW[i * 4 + c] = w / total; });
        }
        g.scale(S, S, S);
        g.setAttribute('skinIndex', new THREE.BufferAttribute(SI, 4));
        g.setAttribute('skinWeight', new THREE.BufferAttribute(SW, 4));
        this.parts.push({ skinned: true, geo: g, mat });
        return this;
    }

    /** A second skin over a part of the body, chosen by its place in the body's texture. */
    overlay(where, pad, mat) {
        const src = this.fit.body.geometry;
        const { position: p, normal: n, uv } = src.attributes;
        const keep = [];
        const idx = src.index;
        for (let f = 0; f < idx.count; f += 3) {
            const t = [idx.getX(f), idx.getX(f + 1), idx.getX(f + 2)];
            if (t.some((i) => where(uv.getX(i), uv.getY(i)))) keep.push(...t);
        }
        const g = new THREE.BufferGeometry();
        const out = new Float32Array(p.count * 3);
        for (let i = 0; i < p.count; i++) {
            out[i * 3] = p.getX(i) + n.getX(i) * pad * this.fit.S;
            out[i * 3 + 1] = p.getY(i) + n.getY(i) * pad * this.fit.S;
            out[i * 3 + 2] = p.getZ(i) + n.getZ(i) * pad * this.fit.S;
        }
        g.setAttribute('position', new THREE.BufferAttribute(out, 3));
        for (const k of ['normal', 'uv', 'skinIndex', 'skinWeight']) g.setAttribute(k, src.attributes[k]);
        g.setIndex(keep);
        this.parts.push({ skinned: true, geo: g, mat });
        return this;
    }
}

// =============================================================================
// Textures and metals
// =============================================================================

let hides = null;
/** Worn leather and shaggy fur: colour and relief, drawn once. */
function hideTextures() {
    if (hides) return hides;
    const make = (s, srgb, draw) => {
        const c = document.createElement('canvas');
        c.width = c.height = s;
        draw(c.getContext('2d'), s, dice(11));
        const t = new THREE.CanvasTexture(c);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        return t;
    };
    const leather = (relief) => (ctx, s, rnd) => {
        ctx.fillStyle = relief ? '#8a8a8a' : '#cfcfcf';
        ctx.fillRect(0, 0, s, s);
        for (let i = 0; i < 2600; i++) {
            const x = rnd() * s, y = rnd() * s, r = 1.2 + rnd() * 2.6;
            const v = relief ? 60 + rnd() * 120 : 150 + rnd() * 90;
            ctx.strokeStyle = `rgba(${v},${v},${v},${relief ? 0.5 : 0.22})`;
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            ctx.ellipse(x, y, r, r * (0.6 + rnd() * 0.5), rnd() * 3, 0, TAU);
            ctx.stroke();
        }
        for (let i = 0; i < 46; i++) {
            ctx.strokeStyle = relief ? `rgba(20,20,20,${0.12 + rnd() * 0.3})` : `rgba(${rnd() < 0.5 ? '40,34,30' : '255,250,240'},${0.08 + rnd() * 0.16})`;
            ctx.lineWidth = 0.6 + rnd() * 1.4;
            const x = rnd() * s, y = rnd() * s, a = rnd() * TAU, l = 10 + rnd() * 60;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + rnd() * 8, y + Math.sin(a) * l * 0.5 + rnd() * 8, x + Math.cos(a) * l, y + Math.sin(a) * l);
            ctx.stroke();
        }
    };
    hides = { leatherMap: make(256, true, leather(false)), leatherBump: make(256, false, leather(true)) };
    for (const t of Object.values(hides)) t.repeat.set(3, 3);
    return hides;
}

let strandSet = null;
/**
 * Hair, painted once. `lock` holds four tapering locks side by side with clear gaps between their strands;
 * `combed` is hair without an end, for the mass underneath. Both run from the root at the top to the tips.
 */
function strandTextures() {
    if (strandSet) return strandSet;
    const make = (w, h, srgb, draw) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        draw(c.getContext('2d'), w, h, dice(29));
        const t = new THREE.CanvasTexture(c);
        t.flipY = false;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        return t;
    };
    const grey = (v) => { const k = Math.round(v * 255); return `rgb(${k},${k},${k})`; };
    const lock = (relief) => (ctx, w, h, rnd) => {
        const cell = w / 4;
        if (relief) { ctx.fillStyle = '#555'; ctx.fillRect(0, 0, w, h); }
        ctx.lineCap = 'round';
        for (let c = 0; c < 4; c++) for (let i = 0; i < 120; i++) {
            const s = rnd() * 2 - 1;
            const start = rnd() * 0.05;
            const end = lerp(1, 0.6, Math.abs(s) ** 1.4) * (0.8 + 0.2 * rnd());
            const tone = 0.34 + 0.66 * rnd();
            const bend = (rnd() - 0.5) * 0.12;
            let px = 0, py = 0;
            ctx.strokeStyle = grey(tone);
            for (let k = 0; k <= 14; k++) {
                const t = lerp(start, end, k / 14);
                const half = cell * 0.4 * (1 - 0.74 * t ** 1.5);
                const x = cell * (c + 0.5) + s * half + Math.sin(t * 3.4 + c * 1.9) * cell * 0.045 + bend * cell * t * t;
                const y = t * h;
                if (k) {
                    ctx.lineWidth = cell * 0.05 * (1 - 0.78 * (k / 14));
                    ctx.beginPath();
                    ctx.moveTo(px, py);
                    ctx.lineTo(x, y);
                    ctx.stroke();
                }
                px = x; py = y;
            }
        }
    };
    const combed = (relief) => (ctx, w, h, rnd) => {
        ctx.fillStyle = relief ? '#444' : '#6a6a6a';
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 520; i++) {
            const x0 = rnd() * w, a = 2 + rnd() * 7, ph = rnd() * TAU;
            ctx.strokeStyle = grey(0.28 + 0.72 * rnd());
            ctx.lineWidth = 0.8 + rnd() * 2.2;
            for (const dx of [-w, 0, w]) {
                ctx.beginPath();
                for (let k = 0; k <= 16; k++) ctx.lineTo(x0 + dx + a * Math.sin((k / 16) * TAU + ph), (k / 16) * h);
                ctx.stroke();
            }
        }
    };
    strandSet = {
        lock: make(512, 512, true, lock(false)), lockBump: make(512, 512, false, lock(true)),
        combed: make(256, 256, true, combed(false)), combedBump: make(256, 256, false, combed(true)),
    };
    return strandSet;
}

const leather = (color, roughness = 0.74) => {
    const t = hideTextures();
    return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.05, map: t.leatherMap, bumpMap: t.leatherBump, bumpScale: 0.6, side: THREE.DoubleSide });
};
const iron = (color, roughness = 0.5) => {
    const t = harnessTextures();
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.9, map: t.plateMap, bumpMap: t.plateBump, bumpScale: 0.02, side: THREE.DoubleSide });
    m.envMapIntensity = 1.25;
    return m;
};
const mail = (color) => {
    const t = harnessTextures();
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.85, map: t.mailMap, bumpMap: t.mailBump, bumpScale: 0.04, side: THREE.DoubleSide });
    m.envMapIntensity = 1.1;
    return m;
};
/** Worked gold: brushed, scuffed, never patterned. */
const gilt = (color, roughness = 0.3, glow = 0) => {
    const t = harnessTextures();
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.96, map: t.plateMap, bumpMap: t.plateBump, bumpScale: 0.03, side: THREE.DoubleSide });
    if (glow) m.emissive.set(color).multiplyScalar(glow);
    m.envMapIntensity = 1.6;
    return m;
};
const cloth = (color) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, bumpMap: clothBump(), bumpScale: 1.4, side: THREE.DoubleSide });
    m.envMapIntensity = 0.7;
    return m;
};
/** Hair, beard or fur in two materials: the mass (`name`) and the locks that break out of it (`nameLock`). Shades are in the vertices. */
const hair = (name, color, { roughness = 0.56, sheen = 0.75 } = {}) => {
    const t = strandTextures();
    const base = { color, roughness, metalness: 0, vertexColors: true, side: THREE.DoubleSide };
    const mass = new THREE.MeshStandardMaterial({ ...base, map: t.combed, bumpMap: t.combedBump, bumpScale: 1.2 });
    const lock = new THREE.MeshStandardMaterial({ ...base, map: t.lock, bumpMap: t.lockBump, bumpScale: 0.9, alphaTest: 0.38, alphaToCoverage: true });
    mass.envMapIntensity = lock.envMapIntensity = sheen;
    return { [name]: mass, [`${name}Lock`]: lock };
};

// =============================================================================
// Heads
// =============================================================================

const HEAD_Z = 0.024;       // the skull's upright axis stands this far forward
const skull = (a, rx = 0.092, front = 0.112, back = 0.104) => 1 / Math.sqrt((Math.sin(a) / rx) ** 2 + (Math.cos(a) / (Math.cos(a) > 0 ? front : back)) ** 2);

/**
 * Locks of hair: curved cards that carry the painted strands, each in its own shade.
 * `grow(i, rnd)` gives { at, out, dir, len, wide } for a lock, or null: where it grows from, which way is off
 * the body there, and the way it sets out. `hang` is how far it bends to the ground, `curl` how much it strays.
 */
function cards(count, grow, { seed = 5, segs = 5, root = 0.45 } = {}) {
    const rnd = dice(seed);
    const pos = [], nor = [], col = [], uv = [], idx = [];
    const side = new THREE.Vector3(), up = new THREE.Vector3(), p = new THREE.Vector3(), d = new THREE.Vector3(), q = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
        const o = grow(i, rnd);
        if (!o) continue;
        const { at, out, dir, len, wide, hang = 0.5, curl = 0.1, tone = 0.72 + rnd() * 0.5 } = o;
        const turn = (rnd() - 0.5) * 2 * curl;
        const cell = Math.floor(rnd() * 4);
        const flip = rnd() < 0.5 ? -1 : 1;
        p.copy(at);
        d.copy(dir).normalize();
        for (let k = 0; k <= segs; k++) {
            const t = k / segs;
            side.crossVectors(d, out).normalize();
            up.crossVectors(side, d).normalize();
            const v = tone * lerp(root, 1, smooth(0, 0.5, t));
            for (let c = -1; c <= 1; c++) {
                q.copy(p).addScaledVector(side, c * wide * 0.5).addScaledVector(up, c ? 0 : wide * 0.17);
                pos.push(q.x, q.y, q.z);
                q.copy(up).addScaledVector(side, c * 0.5).normalize();
                nor.push(q.x, q.y, q.z);
                uv.push((cell + 0.5 + c * flip * 0.49) / 4, t);
                col.push(v, v, v);
            }
            if (k < segs) {
                const b = pos.length / 3 - 3;
                for (const c of [b, b + 1]) idx.push(c, c + 1, c + 3, c + 1, c + 4, c + 3);
            }
            p.addScaledVector(d, len / segs);
            d.y -= hang / segs;
            d.addScaledVector(side, turn / segs).normalize();
        }
    }
    const geo = new THREE.BufferGeometry();
    for (const [name, arr, size] of [['position', pos, 3], ['normal', nor, 3], ['color', col, 3], ['uv', uv, 2]]) geo.setAttribute(name, new THREE.Float32BufferAttribute(arr, size));
    geo.setIndex(idx);
    return geo;
}

/** Shades for a mass of hair: `shade(t, u)` over the rows and columns of a `surface`. */
function shadeRows(geo, rows, cols, shade) {
    const col = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) {
        const k = (i * (cols + 1) + j) * 3;
        col[k] = col[k + 1] = col[k + 2] = shade(i / rows, j / cols);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
}

/**
 * A full beard: a dense mass that follows the jaw from ear to ear, locks breaking out of it all the way
 * down, and a moustache laid over its upper edge.
 * @param {object} o len: how far it hangs below the chin; wide: how full it is; fork: split in two points
 */
function beard(T, mat, { len = 0.14, wide = 1, fork = 0, count = 150, seed = 3, moustache = 1 } = {}) {
    const CHIN = 1.508;
    const top = (a) => {
        const A = Math.abs(a) / D2R;
        return 1.546 + 0.030 * smooth(14, 34, A) + 0.012 * smooth(40, 70, A) + 0.052 * smooth(72, 100, A);
    };
    const tip = (a) => {
        const A = Math.abs(a) / D2R;
        const split = fork ? -0.05 * fork * bump(A, 0, 9) : 0;
        return CHIN - len * Math.pow(Math.max(0, Math.cos(a * 0.86)), 1.6) + 0.028 * smooth(60, 100, A) - split;
    };
    const face = (a) => skull(a, 0.079, 0.103, 0.09);
    const at = (t, a, out, extra = 0) => {
        const y = lerp(top(a), tip(a), t);
        const below = clamp01((CHIN + 0.012 - y) / (len + 0.02));
        const full = 0.015 * wide * Math.sin(Math.PI * Math.min(0.78, 0.12 + t)) * (1 - 0.35 * smooth(60, 100, Math.abs(a) / D2R));
        const r = (face(a) + full + extra) * (1 - 0.66 * Math.pow(below, 1.3));
        return out.set(Math.sin(a) * r, y, HEAD_Z + 0.006 + Math.cos(a) * r - 0.012 * below);
    };
    const set = T.set();
    const mass = surface((t, u, out) => at(t * 0.94, lerp(-100, 100, u) * D2R, out), 12, 56, { uRep: 5, vRep: 1.2 });
    addColoured(set, shadeRows(mass, 12, 56, (t) => lerp(0.62, 0.5, t)), mat);
    const p = new THREE.Vector3(), q = new THREE.Vector3(), out = new THREE.Vector3();
    addColoured(set, cards(count, (i, rnd) => {
        const a = (rnd() * 2 - 1) * 97 * D2R;
        const t = 0.02 + Math.pow(rnd(), 0.85) * 0.74;
        at(t, a, p, -0.003);
        out.set(Math.sin(a), 0.12, Math.cos(a));
        // along the mass, and a little out of it
        at(Math.min(1, t + 0.12), a, q).sub(p).normalize().addScaledVector(out, 0.14 + rnd() * 0.26);
        q.x += (rnd() - 0.5) * 0.25;
        const c = Math.max(0, Math.cos(a));
        return { at: p, out, dir: q, len: (0.042 + 0.03 * rnd() + len * 0.46 * c * c) * (1.12 - t * 0.3), wide: 0.026 + rnd() * 0.014, hang: 0.45, curl: 0.22 };
    }, { seed }), `${mat}Lock`);
    if (moustache) addColoured(set, cards(34, (i, rnd) => {
        const s = i % 2 ? 1 : -1;
        const u = (i >> 1) / 16;
        p.set(s * (0.003 + u * 0.037), 1.586 - u * 0.011 - rnd() * 0.004, 0.133 - u * 0.017);
        out.set(s * 0.35, 0.25, 1);
        q.set(s * (0.8 + u * 0.15), -0.42 - u * 0.75, 0.34 - u * 0.3);
        return { at: p, out, dir: q, len: (0.05 + 0.036 * u + rnd() * 0.012) * moustache, wide: 0.019, hang: 0.85, curl: 0.1, tone: 0.85 + rnd() * 0.4 };
    }, { seed: seed + 20, segs: 4, root: 0.7 }), `${mat}Lock`);
    T.on('head', set);
}

/**
 * A comb of horsehair along the middle of a helm.
 * @param {(k: number, out: THREE.Vector3) => THREE.Vector3} line the helm's middle line, 0 at the brow and 1 at the nape
 */
function combCrest(set, line, mat, metal, { high = 0.13, count = 200, seed = 4 } = {}) {
    const mid = V(0, 1.64, HEAD_Z - 0.02);
    const p = new THREE.Vector3(), q = new THREE.Vector3(), n = new THREE.Vector3();
    const rail = [];
    for (let i = 0; i <= 18; i++) { line(i / 18, p); rail.push(p.clone().addScaledVector(n.copy(p).sub(mid).setX(0).normalize(), 0.008)); }
    set.bar(rail, 0.0135, metal, 10);
    addColoured(set, cards(count, (i, rnd) => {
        const s = i % 2 ? 1 : -1;
        const k = rnd();
        line(k, p);
        n.copy(p).sub(mid).setX(0).normalize();
        p.addScaledVector(n, 0.008);
        p.x += s * (0.004 + rnd() * 0.007);
        line(Math.min(1, k + 0.05), q).sub(line(Math.max(0, k - 0.05), new THREE.Vector3())).setX(0).normalize();
        q.multiplyScalar(0.38 + 0.3 * k).add(n);
        q.x += s * 0.06;
        return { at: p, out: V(s, 0, 0), dir: q, len: high * (0.72 + 0.4 * Math.sin(Math.PI * (0.12 + k * 0.8))) * (0.88 + rnd() * 0.24), wide: 0.05, hang: 0.16, curl: 0.12 };
    }, { seed, segs: 5, root: 0.4 }), `${mat}Lock`);
}

/** PlateSet keeps no vertex colours, so hair goes in as a part of its own. */
function addColoured(set, geo, mat) {
    if (!set.coloured) {
        set.coloured = new Map();
        const build = set.build.bind(set);
        set.build = (mirror) => {
            const group = build(mirror);
            for (const [m, list] of set.coloured) group.add(new THREE.Mesh(joinColoured(list), m));
            return group;
        };
    }
    if (!set.coloured.has(mat)) set.coloured.set(mat, []);
    set.coloured.get(mat).push(geo);
}

function joinColoured(list) {
    const names = [['position', 3], ['normal', 3], ['color', 3], ['uv', 2]];
    const total = list.reduce((n, g) => n + g.attributes.position.count, 0);
    const out = new THREE.BufferGeometry();
    for (const [name, size] of names) {
        const arr = new Float32Array(total * size);
        let o = 0;
        for (const g of list) { const a = g.attributes[name]; if (a) arr.set(a.array.subarray(0, a.count * size), o); o += g.attributes.position.count * size; }
        out.setAttribute(name, new THREE.BufferAttribute(arr, size));
    }
    const idx = [];
    let base = 0;
    for (const g of list) { for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + base); base += g.attributes.position.count; }
    out.setIndex(idx);
    return out;
}

/**
 * A helm as one shell: a dome over the skull whose lower rim is cut by `rim(A)` (degrees from the front).
 * Returns the function of its surface, for trims and bands.
 */
function helmFn({ rx = 0.115, front = 0.140, back = 0.122, waist = 1.672, high = 0.118, point = 0, rim, flare = () => 0 }) {
    return (t, u, out) => {
        const a = (u - 0.5) * TAU;
        const A = Math.abs(a) / D2R;
        let r = skull(a, rx, front, back);
        let y;
        if (t < 0.5) {
            const th = (t / 0.5) * Math.PI * 0.5;
            const k = Math.sin(th);
            y = waist + high * Math.cos(th) + point * Math.pow(1 - k, 2.2);
            r *= lerp(k, k * (0.72 + 0.28 * k), point > 0 ? 1 : 0);
        } else {
            const s = (t - 0.5) / 0.5;
            const end = rim(A);
            y = lerp(waist, end, s);
            r *= 1 + flare(A, y);
        }
        return out.set(Math.sin(a) * r, y, HEAD_Z - 0.002 + Math.cos(a) * r);
    };
}

// =============================================================================
// Harness
// =============================================================================

/** A broad belt with rims, studs and whatever buckle `buckle(set, z)` puts on it. */
function belt(T, { y = 1.045, high = 0.036, pad = 0.034, mat = 'leather', trim = null, studs = 0, stud = 'iron', buckle = null } = {}) {
    const set = T.set();
    const fn = hoopFn(y + high, y - high, pad, pad + 0.003);
    set.add(surface(fn, 3, 56, { closed: true, uRep: 6, vRep: 0.5 }), mat);
    if (trim) { set.edge(fn, 0, 0.005, trim, 56); set.edge(fn, 1, 0.005, trim, 56); }
    const p = new THREE.Vector3();
    for (let i = 0; i < studs; i++) {
        const a = ((i + 0.5) / studs) * TAU;
        trunkRing(y, a, pad + 0.004, p);
        set.prim(new THREE.SphereGeometry(0.0105, 8, 6), stud, p.clone(), [0, a, 0], [1, 1, 0.6]);
    }
    trunkRing(y, 0, pad, p);
    if (buckle) buckle(set, p.z);
    T.on('hips', set);
}

/** Leather strips hung from the belt in two layers. They follow the thighs, so a stride opens them. */
function skirt(T, { strips = 17, y = 1.03, len = 0.34, width = 0.072, mat = 'leather', below = 'leatherDark', tip = null, trim = null, studs = 'iron', front = null, pad = 0.03 } = {}) {
    const set = T.set();
    const rnd = dice(23);
    for (const layer of below ? [1, 0] : [0]) for (let i = 0; i < strips; i++) {
        const mid = ((i + layer * 0.5) / strips) * TAU;
        const L = len * (0.92 + rnd() * 0.12) * (layer ? 1.12 : 1) * (front && Math.abs(Math.sin(mid / 2)) < 0.16 ? front : 1);
        const half = (width / 2) / 0.225;
        const strip = (t, u, out) => {
            const yy = y - L * t;
            const narrow = t > 0.86 ? 1 - ((t - 0.86) / 0.14) ** 2 * 0.8 : 1;
            trunkRing(Math.max(0.93, yy), mid + (u - 0.5) * 2 * half * narrow, pad - layer * 0.011 + 0.052 * t + 0.007 * Math.sin(Math.PI * u), out);
            out.y = yy;
            return out;
        };
        set.add(surface(strip, 9, 4, { uRep: 0.5, vRep: 1.6 }), layer ? below : mat);
        if (layer) continue;
        if (tip) {
            const end = (t, u, out) => { const p = strip(lerp(0.8, 1, t), u, out); p.x *= 1.012; p.z *= 1.012; return p; };
            set.add(surface(end, 3, 4, { uRep: 0.3, vRep: 0.3 }), tip);
        }
        if (trim) set.edge(strip, 0.9, 0.0055, trim, 6);
        if (studs) for (const t of [0.2, 0.42, 0.64]) set.prim(new THREE.SphereGeometry(0.0095, 7, 5), studs, strip(t, 0.5, new THREE.Vector3()), [0, mid, 0], [1, 1, 0.6]);
    }
    for (const m of set.build().children) {
        T.skinned(m.geometry, m.material, (x, yy) => {
            const leg = smooth(1.01, 0.74, yy) * 0.78;
            const left = smooth(-0.075, 0.075, x);
            return [['hips', 1 - leg], ['leftupleg', leg * left], ['rightupleg', leg * (1 - left)]];
        });
    }
}

/** A long cloth or apron hanging in front (or behind) of the legs. */
function hanging(T, { y = 1.035, len = 0.55, width = 0.2, behind = false, mat = 'cloth', trim = null, pad = 0.052 } = {}) {
    const mid = behind ? Math.PI : 0;
    const set = T.set();
    const fn = (t, u, out) => {
        const yy = y - len * t;
        const s = (u - 0.5) * 2;
        trunkRing(Math.max(0.93, yy), mid + (s * (width / 2) * (1 + 0.12 * t)) / 0.19, pad + 0.035 * t + 0.007 * Math.sin(u * 15) * t, out);
        out.y = yy + (t > 0.98 ? 0.012 * Math.sin(u * 22) : 0);
        return out;
    };
    set.add(surface(fn, 12, 12, { uRep: 1, vRep: 2 }), mat);
    if (trim) { set.edge(fn, 1, 0.006, trim, 14); set.edge(fn, 0.03, 0.0045, trim, 14, true); set.edge(fn, 0.97, 0.0045, trim, 14, true); }
    for (const m of set.build().children) {
        T.skinned(m.geometry, m.material, (x, yy) => {
            const leg = smooth(1.0, 0.62, yy) * 0.62;
            const left = smooth(-0.11, 0.11, x);
            return [['hips', 1 - leg], ['leftupleg', leg * left], ['rightupleg', leg * (1 - left)]];
        });
    }
}

/** A strap laid on the body round a loop: centre and the two half-axes of the ring it lies on, gear units. */
function strap(T, centre, a1, a2, { width = 0.042, pad = 0.007, mat = 'leather', from = 0, to = TAU, studs = 0, stud = 'iron' } = {}) {
    const across = new THREE.Vector3().crossVectors(a1, a2).normalize();
    const fn = (t, u, out) => {
        const a = lerp(from, to, u);
        return out.copy(centre).addScaledVector(a1, Math.cos(a)).addScaledVector(a2, Math.sin(a)).addScaledVector(across, (t - 0.5) * width);
    };
    const geo = T.hug(surface(fn, 3, 72, { uRep: 5, vRep: 0.4 }), pad, { passes: 3 });
    T.skinned(geo, mat);
    if (!studs) return;
    const set = T.set();
    const pos = geo.attributes.position, nor = geo.attributes.normal;
    for (let i = 0; i < studs; i++) {
        const k = 73 + Math.round(((i + 0.5) / studs) * 72);
        const n = V(nor.getX(k), nor.getY(k), nor.getZ(k));
        const g = new THREE.SphereGeometry(0.009, 7, 5);
        set.add(g.translate(pos.getX(k) + n.x * 0.002, pos.getY(k) + n.y * 0.002, pos.getZ(k) + n.z * 0.002), stud);
    }
    for (const m of set.build().children) T.skinned(m.geometry, m.material);
}

/**
 * Links of chain laid one after another, each turned against the last.
 * @param {THREE.Vector3[]} at one place for each link, evenly spaced
 * @param {THREE.Vector3[]} off which way is off the body at each of them
 */
function links(set, at, off, mat, { r = 0.0165, thick = 0.005, closed = false } = {}) {
    const n = at.length;
    const along = new THREE.Vector3(), out = new THREE.Vector3(), side = new THREE.Vector3(), m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
        along.copy(at[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]).sub(at[closed ? (i + n - 1) % n : Math.max(0, i - 1)]).normalize();
        side.crossVectors(off[i], along).normalize();
        out.crossVectors(along, side).normalize();
        const g = new THREE.TorusGeometry(r, thick, 5, 11).scale(1.42, 1, 1).rotateX(i % 2 ? 0.78 : -0.78);
        set.add(g.applyMatrix4(m.makeBasis(along, side, out).setPosition(at[i])), mat);
    }
}
/** How far apart links of that size sit. */
const linkStep = (r, thick) => 2 * (1.42 * r - thick * 0.9);

/** A chain worn round the body on the loop a `strap` would lie on. */
function chainRound(T, centre, a1, a2, mat, { pad = 0.017, r = 0.0185, thick = 0.0058 } = {}) {
    const across = new THREE.Vector3().crossVectors(a1, a2).normalize();
    const cols = 72;
    const loop = T.hug(surface((t, u, out) => out.copy(centre).addScaledVector(a1, Math.cos(u * TAU)).addScaledVector(a2, Math.sin(u * TAU)).addScaledVector(across, (t - 0.5) * 0.03), 2, cols), pad, { passes: 3 });
    const row = (attr) => Array.from({ length: cols }, (_, j) => new THREE.Vector3().fromBufferAttribute(loop.attributes[attr], cols + 1 + j));
    const skin = row('position'), normal = row('normal');
    const line = new THREE.CatmullRomCurve3(skin, true);
    const n = 2 * Math.round(line.getLength() / linkStep(r, thick) / 2);
    const at = line.getSpacedPoints(n).slice(0, n);
    const off = at.map((p) => normal[skin.reduce((best, q, j) => (q.distanceToSquared(p) < skin[best].distanceToSquared(p) ? j : best), 0)]);
    const set = T.set();
    links(set, at, off, mat, { r, thick, closed: true });
    // A link does not bend: all of it goes with the skin under its middle.
    const weights = at.map((p) => T.weights(p.x, p.y, p.z));
    for (const m of set.build().children) {
        const each = m.geometry.attributes.position.count / n;
        T.skinned(m.geometry, m.material, (x, y, z, i) => weights[Math.floor(i / each)]);
    }
}

function bracers(T, { from = 0.515, to = 0.69, mat = 'iron', trim = 'trim', ribs = 0, rib = 'iron' } = {}) {
    const set = T.set();
    const fn = sleeveFn(FOREARM, from, to);
    set.add(surface(fn, 5, 28, { closed: true, uRep: 2, vRep: 0.6 }), mat);
    if (trim) { set.edge(fn, 0, 0.0062, trim, 28); set.edge(fn, 1, 0.0056, trim, 28); }
    for (let i = 0; i < ribs; i++) set.edge(fn, (i + 1) / (ribs + 1), 0.005, rib, 28);
    T.both('forearm', set);
}

function armRings(T, at, mat = 'trim', r = 0.0075) {
    const set = T.set();
    for (const x of at) set.edge(sleeveFn(UPPER_ARM, x, x + 0.001), 0, r, mat, 32);
    T.both('arm', set);
}

function greaves(T, { mat = 'iron', trim = 'trim', knee = true, top = 0.455, bottom = 0.17 } = {}) {
    const set = T.set();
    const row = [];
    const fn = (t, u, out) => {
        const a = (u - 0.5) * TAU;
        const c = Math.cos(a);
        const y = lerp(top + (c > 0 ? 0.05 * c * c : 0), bottom, t);
        const [cx, cz, rx, rz] = lookup(SHIN, y, row);
        return out.set(cx + rx * 1.03 * Math.sin(a), y, cz + rz * 1.02 * c + (c > 0 ? 0.012 * bump(rx * Math.sin(a), 0, 0.022) : 0));
    };
    set.add(surface(fn, 8, 32, { closed: true, uRep: 2, vRep: 1 }), mat);
    if (trim) { set.edge(fn, 0, 0.0065, trim, 36); set.edge(fn, 1, 0.006, trim, 32); }
    T.both('leg', set);
    if (!knee) return;
    const thigh = T.set();
    const KNEE = V(0.108, 0.535, -0.005);
    const cap = capFn(KNEE, 0.124, V(0, -0.36, 0.93), V(1, 0, 0), 0, 56 * D2R, 0, TAU, V(0.9, 1, 1));
    thigh.add(surface(cap, 6, 26, { closed: true, uRep: 2, vRep: 0.5 }), mat);
    if (trim) thigh.edge(cap, 1, 0.006, trim, 30);
    T.both('upleg', thigh);
}

/** A heavy pauldron. `spikes` stand on its crown; `lames` is how many plates hang below the dome. */
function pauldron(T, { mat = 'iron', under = 'under', trim = 'trim', seam = null, spikes = 0, spike = 'iron', lames = 2, size = 1, only = null } = {}) {
    const pole = V(Math.cos(74 * D2R), Math.sin(74 * D2R), 0.06);
    const outer = V(1, 0, 0);
    const set = T.set();
    const R = 0.146 * size;
    const dome = capFn(SHOULDER, R, pole, outer, 0, 64 * D2R);
    set.add(surface(dome, 10, 34, { closed: true, uRep: 2, vRep: 0.6 }), mat);
    set.edge(dome, 1, 0.0078, trim, 44);
    for (let i = 0; i < lames; i++) {
        const lame = capFn(SHOULDER, R * (0.985 - i * 0.02), pole, outer, (59 + i * 17) * D2R, (80 + i * 17) * D2R, -112 * D2R, 112 * D2R);
        set.add(surface(lame, 3, 26, { uRep: 1.5, vRep: 0.3 }), i % 2 ? mat : under);
        set.edge(lame, 1, 0.0055, trim, 30);
        if (seam) set.edge(lame, 0.36, 0.0042, seam, 30);
    }
    for (let i = 0; i < spikes; i++) {
        const k = spikes === 1 ? 0 : i / (spikes - 1) - 0.5;
        const dir = pole.clone().applyAxisAngle(V(0, 0, 1), -0.42).applyAxisAngle(V(1, 0, 0), k * 1.5).normalize();
        const h = 0.135 * size * (1 - Math.abs(k) * 0.55);
        const at = SHOULDER.clone().addScaledVector(dir, R + h * 0.46);
        const g = new THREE.ConeGeometry(0.026 * size, h, 12);
        g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir)).translate(at.x, at.y, at.z);
        set.add(g, spike);
        const collar = new THREE.TorusGeometry(0.027 * size, 0.006, 8, 18);
        const foot = SHOULDER.clone().addScaledVector(dir, R + 0.002);
        collar.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), dir)).translate(foot.x, foot.y, foot.z);
        set.add(collar, trim);
    }
    if (only) T.on(`${only}shoulder`, set, { mirror: only === 'right', side: only });
    else T.both('shoulder', set, true);
}

/** A shaggy pelt round the neck and over the shoulders; `only` (1 or -1) keeps it to one side. */
function pelt(T, mat, { count = 460, long = 0.085, low = 0, seed = 9, only = 0 } = {}) {
    const base = (t, a, out) => {
        const c = Math.cos(a);
        const front = c > 0;
        const wide = Math.sign(Math.sin(a)) * Math.pow(Math.abs(Math.sin(a)), 0.85);
        const x0 = 0.105 * wide, z0 = -0.030 + 0.108 * c, y0 = 1.525 - (front ? 0.045 : -0.005) * Math.abs(c);
        const x1 = 0.262 * wide, z1 = -0.066 + (front ? 0.172 : 0.178) * c, y1 = 1.452 - (front ? 0.085 + low : 0.06 + low) * Math.abs(c) ** 1.2;
        const k = Math.pow(t, 0.9);
        return out.set(lerp(x0, x1, k), lerp(y0, y1, k) + 0.030 * Math.sin(Math.PI * k), lerp(z0, z1, k));
    };
    const geo = T.hug(surface((t, u, out) => base(t, (u - 0.5) * TAU, out), 8, 48, { closed: true, uRep: 9, vRep: 1.6 }), 0.013, { least: true });
    const pos = geo.attributes.position, nor = geo.attributes.normal;
    const set = T.set();
    if (only) {
        // Cut away the half that is not worn.
        const keep = [];
        for (let f = 0; f < geo.index.count; f += 3) {
            const t = [0, 1, 2].map((k) => geo.index.getX(f + k));
            if (t.every((k) => pos.getX(k) * only > -0.075)) keep.push(...t);
        }
        geo.setIndex(keep);
    }
    addColoured(set, shadeRows(geo, 8, 48, () => 0.4), mat);
    const p = new THREE.Vector3(), q = new THREE.Vector3(), n = new THREE.Vector3();
    addColoured(set, cards(count, (i, rnd) => {
        const row = Math.min(7, Math.floor(Math.pow(rnd(), 0.7) * 8)), c = Math.floor(rnd() * 48);
        const k = row * 49 + c, k2 = k + 49;
        const f = rnd();
        p.set(lerp(pos.getX(k), pos.getX(k2), f), lerp(pos.getY(k), pos.getY(k2), f), lerp(pos.getZ(k), pos.getZ(k2), f));
        if (only && p.x * only < -0.05 - rnd() * 0.045) return null;
        n.set(nor.getX(k), nor.getY(k), nor.getZ(k));
        // It lies the way the hide falls, from the neck outward
        q.set(pos.getX(k2) - pos.getX(k), pos.getY(k2) - pos.getY(k), pos.getZ(k2) - pos.getZ(k)).normalize().addScaledVector(n, 0.34 + rnd() * 0.3);
        q.x += (rnd() - 0.5) * 0.5;
        q.z += (rnd() - 0.5) * 0.5;
        const spine = 0.6 + 0.4 * Math.abs(Math.sin((c / 48) * TAU));
        return { at: p, out: n, dir: q, len: long * (0.7 + rnd() * 0.7) * (0.75 + row * 0.06), wide: 0.034 + rnd() * 0.018, hang: 0.55, curl: 0.35, tone: (0.5 + rnd() * 0.75) * spine };
    }, { seed, segs: 4, root: 0.35 }), `${mat}Lock`);
    T.on('spine2', set);
}

/** A roll of fur along a line, such as the upper edge of a cloak. */
function furRoll(T, line, mat, { count = 190, long = 0.07, thick = 0.026, seed = 13, bone = 'spine2' } = {}) {
    const set = T.set();
    const curve = new THREE.CatmullRomCurve3(line);
    const mid = V(0, 1.42, -0.04);
    const p = new THREE.Vector3(), q = new THREE.Vector3(), n = new THREE.Vector3(), tan = new THREE.Vector3();
    addColoured(set, cards(count, (i, rnd) => {
        const u = rnd();
        curve.getPoint(u, p);
        curve.getTangent(u, tan);
        n.copy(p).sub(mid).setY(0.06).addScaledVector(tan, -n.dot(tan)).normalize();
        const a = -0.5 + rnd() * 2.1;
        q.copy(n).multiplyScalar(Math.cos(a));
        q.y += Math.sin(a);
        p.addScaledVector(q, thick);
        const out = q.clone();
        q.addScaledVector(tan, (rnd() - 0.5) * 0.9);
        q.y -= 0.7;
        return { at: p, out, dir: q, len: long * (0.7 + rnd() * 0.6), wide: 0.036 + rnd() * 0.016, hang: 0.9, curl: 0.3, tone: 0.5 + rnd() * 0.8 };
    }, { seed, segs: 4, root: 0.4 }), `${mat}Lock`);
    T.on(bone, set);
}

/** A broad collar of plates lying on the chest and shoulders. */
function collar(T, { mat = 'trim', rows = [['trim', 0, 0.34], ['stone', 0.36, 0.5], ['trim', 0.52, 0.78], ['stone', 0.8, 0.88], ['trim', 0.9, 1]], low = 1.335 } = {}) {
    const base = (t, a, out) => {
        const c = Math.cos(a), s = Math.sin(a);
        const front = c > 0;
        const x0 = 0.108 * s, z0 = -0.032 + 0.103 * c, y0 = 1.512 - (front ? 0.030 : -0.004) * Math.abs(c);
        const x1 = 0.215 * Math.sign(s) * Math.abs(s) ** 0.9, z1 = -0.060 + (front ? 0.175 : 0.155) * c, y1 = 1.462 - (front ? 1.462 - low : 0.075) * Math.abs(c) ** 1.4;
        return out.set(lerp(x0, x1, t), lerp(y0, y1, t) + 0.022 * Math.sin(Math.PI * t), lerp(z0, z1, t));
    };
    const set = T.set();
    const p = new THREE.Vector3();
    rows.forEach(([m, t0, t1], i) => {
        const geo = surface((t, u, out) => base(lerp(t0, t1, t), (u - 0.5) * TAU, out), 3, 60, { closed: true, uRep: 8, vRep: 0.4 });
        T.skinned(T.hug(geo, i % 2 ? 0.008 : 0.012, { passes: 3 }), m);
    });
    for (let i = 0; i < 18; i++) {
        const a = ((i - 8.5) / 18) * 2.5;
        base(1.0, a, p);
        const [near] = T.fit.near(p.x, p.y, p.z, 1);
        const n = T.fit.body.geometry.attributes.normal;
        p.addScaledVector(V(n.getX(near[1]), n.getY(near[1]), n.getZ(near[1])), 0.02);
        set.prim(new THREE.SphereGeometry(0.0095, 8, 6), mat, V(p.x, p.y - 0.014, p.z + 0.004), [0, a, 0], [1, 1.7, 0.7]);
    }
    for (const m of set.build().children) T.skinned(m.geometry, m.material);
}

/** Pose a hanging thing under its hook: its own -Y follows gravity, with a swing of its own. */
function pendulum(node, { stiff = 46, damp = 2.4 } = {}) {
    const lean = V(0, -1, 0), rate = V(0, 0, 0), want = new THREE.Vector3(), at = new THREE.Vector3(), last = new THREE.Vector3(), q = new THREE.Quaternion(), down = V(0, -1, 0);
    let started = false;
    return (dt) => {
        node.getWorldPosition(at);
        want.copy(last).sub(at).divideScalar(Math.max(dt, 0.008));
        last.copy(at);
        if (!started || want.lengthSq() > 900) want.set(0, 0, 0);
        started = true;
        want.multiplyScalar(0.13).add(down).normalize();
        const h = Math.min(dt, 0.034);
        rate.addScaledVector(want.sub(lean), stiff * h).multiplyScalar(Math.max(0, 1 - damp * h));
        lean.addScaledVector(rate, h).normalize();
        node.parent.getWorldQuaternion(q).invert();
        node.quaternion.setFromUnitVectors(down, at.copy(lean).applyQuaternion(q).normalize());
    };
}

// =============================================================================
// Skin: painted once on the body's texture (see the layout in tools/warlord-slim)
// =============================================================================

/**
 * Drawing tools in the texture's own measure (0-1). The body's layout: face 0-0.5 x 0-0.4 (mouth at 0.25,
 * 0.222); left arm 0.6-0.86 x 0.10-0.29 and right arm x 0.31-0.49, shoulder at the left, hands beyond 0.86;
 * torso 0-0.6 x 0.6-1 with the breastbone at 0.30 and the back at its two ends; eyes and teeth in the middle
 * of the top, which every wash must leave alone.
 */
function painter(ctx, w, h, seed = 3) {
    const rnd = dice(seed);
    const skin = () => {
        ctx.beginPath();
        ctx.rect(0, 0, 0.5 * w, 0.402 * h);
        ctx.rect(0, 0.402 * h, 0.6 * w, 0.6 * h);
        ctx.rect(0.6 * w, 0.104 * h, 0.4 * w, 0.9 * h);
        ctx.rect(0.82 * w, 0, 0.18 * w, 0.11 * h);
        ctx.rect(0.5 * w, 0.2 * h, 0.1 * w, 0.1 * h);
    };
    const blob = (cx, cy, rx, ry, rgb, alpha, hard = 0.1) => {
        ctx.save();
        ctx.translate(cx * w, cy * h);
        ctx.scale(rx * w, ry * h);
        const g = ctx.createRadialGradient(0, 0, hard, 0, 0, 1);
        g.addColorStop(0, `rgba(${rgb},${alpha})`);
        g.addColorStop(0.6, `rgba(${rgb},${alpha * 0.6})`);
        g.addColorStop(1, `rgba(${rgb},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
    };
    const P = {
        rnd, blob,
        /** Keep what follows on the skin. */
        onSkin(fn) { ctx.save(); skin(); ctx.clip(); fn(); ctx.restore(); },
        within(x, y, ww, hh, fn) { ctx.save(); ctx.beginPath(); ctx.rect(x * w, y * h, ww * w, hh * h); ctx.clip(); fn(); ctx.restore(); },
        tone(rgb, mode = 'multiply', alpha = 1) {
            P.onSkin(() => { ctx.globalCompositeOperation = mode; ctx.globalAlpha = alpha; ctx.fillStyle = `rgb(${rgb})`; ctx.fillRect(0, 0, w, h); });
        },
        /** The model's own tattoos, washed out with the colour of the skin round them. */
        noTattoos() {
            const S = '188,138,110';
            for (const [x, y, a, b] of [[0.055, 0.355, 0.062, 0.066], [0.445, 0.355, 0.062, 0.066], [0.12, 0.65, 0.064, 0.058], [0.244, 0.677, 0.06, 0.056], [0.1, 0.57, 0.075, 0.048], [0.5, 0.57, 0.075, 0.048], [0.655, 0.404, 0.078, 0.062]]) {
                blob(x, y, a, b, S, 0.97, 0.55);
                blob(x, y, a * 0.9, b * 0.9, S, 0.9, 0.5);
            }
        },
        /** A cloud of soft spots: soot, ash, bruising. */
        cloud(x, y, rx, ry, rgb, alpha, n = 60) {
            for (let i = 0; i < n; i++) {
                const a = rnd() * TAU, d = Math.sqrt(rnd());
                const r = 0.012 + rnd() * 0.03;
                blob(x + Math.cos(a) * d * rx, y + Math.sin(a) * d * ry, r, r, rgb, alpha * (0.35 + rnd() * 0.65));
            }
        },
        /** A painted line with a dry brush's broken edge. `pts` are [x, y] pairs. */
        stroke(pts, width, rgb, alpha = 0.9, dry = 0.35) {
            ctx.save();
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            const hairs = Math.max(4, Math.round(width * w / 2.4));
            for (let k = 0; k < hairs; k++) {
                const o = (k / (hairs - 1) - 0.5) * width;
                ctx.strokeStyle = `rgba(${rgb},${alpha * (1 - dry * rnd())})`;
                ctx.lineWidth = Math.max(1.2, (width * w / hairs) * (1.1 + rnd() * 0.9));
                ctx.beginPath();
                pts.forEach(([x, y], i) => {
                    const [x2, y2] = pts[Math.min(pts.length - 1, i + 1)], [x1, y1] = pts[Math.max(0, i - 1)];
                    const l = Math.hypot(x2 - x1, y2 - y1) || 1;
                    const px = (x - ((y2 - y1) / l) * o + (rnd() - 0.5) * width * 0.05) * w, py = (y + ((x2 - x1) / l) * o + (rnd() - 0.5) * width * 0.05) * h;
                    if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
                });
                ctx.stroke();
            }
            ctx.restore();
        },
        /** A healed cut: a pale raised line with a dark lip. */
        scar(pts, width = 0.0035, rgb = '206,146,122') {
            const draw = (dx, dy, c, a, lw) => {
                ctx.strokeStyle = `rgba(${c},${a})`;
                ctx.lineWidth = lw * w;
                ctx.lineCap = 'round';
                ctx.beginPath();
                pts.forEach(([x, y], i) => { const X = (x + dx) * w, Y = (y + dy) * h; if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); });
                ctx.stroke();
            };
            draw(0.0006, 0.0012, '62,24,18', 0.4, width * 1.9);
            draw(0, 0, rgb, 0.62, width);
            draw(-0.0003, -0.0005, '236,190,168', 0.35, width * 0.4);
        },
        /** Short hair showing through the skin of the head and jaw. */
        stubble(rgb = '28,22,20', alpha = 0.5) {
            for (let i = 0; i < 5200; i++) {
                const x = rnd() * 0.5, y = rnd() * 0.34;
                const face = Math.hypot((x - 0.25) / 0.128, (y - 0.166) / 0.098);
                const jaw = Math.hypot((x - 0.25) / 0.16, (y - 0.2) / 0.115);
                if (face < 1 && y < 0.2) continue;
                if (y > 0.2 && jaw > 1) continue;
                if (Math.hypot((x - 0.25) / 0.046, (y - 0.2225) / 0.016) < 1) continue;
                ctx.fillStyle = `rgba(${rgb},${alpha * (0.4 + rnd() * 0.6)})`;
                ctx.fillRect(x * w, y * h, 1.8, 1.8 + rnd() * 2.2);
            }
        },
        brows(rgb = '26,18,14', heavy = 1) {
            ctx.save();
            ctx.lineCap = 'round';
            for (const s of [-1, 1]) for (let i = 0; i < 60; i++) {
                const t = i / 59;
                const x = 0.25 + s * (0.022 + t * 0.078), y = 0.1185 - 0.004 * Math.sin(t * Math.PI) + (rnd() - 0.5) * 0.007 * heavy * (1 - t * 0.6) - (1 - t) * -0.004;
                ctx.strokeStyle = `rgba(${rgb},${0.75 - t * 0.2})`;
                ctx.lineWidth = w * 0.0016;
                ctx.beginPath();
                ctx.moveTo(x * w, y * h);
                ctx.lineTo((x + s * 0.011) * w, (y - 0.0035 + t * 0.004) * h);
                ctx.stroke();
            }
            ctx.restore();
        },
        /** Dark round the eyes: kohl, or no sleep. */
        eyes(rgb = '24,14,12', alpha = 0.5) {
            for (const x of [0.188, 0.312]) { blob(x, 0.141, 0.052, 0.026, rgb, alpha, 0.2); blob(x, 0.137, 0.044, 0.013, rgb, alpha, 0.3); }
        },
    };
    return P;
}

const WOAD = '30,74,150';

/** What each man's skin shows. Colours are laid on before the tone, so they darken with it. */
const SKINS = {
    malchor(P) {
        P.noTattoos();
        // Burnt by his own trade: red, tight skin over the left arm and shoulder, soot to the elbows.
        P.onSkin(() => {
            for (const [x, y, rx, ry] of [[0.68, 0.19, 0.09, 0.09], [0.39, 0.66, 0.085, 0.05], [0.425, 0.73, 0.06, 0.07]]) { P.cloud(x, y, rx, ry, '150,52,34', 0.5, 70); P.cloud(x, y, rx, ry, '214,120,92', 0.35, 30); }
            for (const y of [0.195, 0.405]) { P.cloud(0.85, y, 0.11, 0.11, '18,13,12', 0.62, 190); P.cloud(0.94, y, 0.08, 0.16, '14,10,10', 0.7, 150); }
            P.cloud(0.25, 0.085, 0.16, 0.05, '22,15,13', 0.35, 60);
            P.cloud(0.30, 0.70, 0.16, 0.06, '26,18,15', 0.22, 50);
        });
        P.eyes('12,8,8', 0.7);
        P.brows('16,12,11', 1.4);
        P.stubble('18,14,13', 0.6);
        P.tone('214,158,132');
        P.scar([[0.315, 0.085], [0.335, 0.13], [0.33, 0.165], [0.345, 0.2]], 0.005);
    },
    reaver(P, o) {
        if (o.twin) P.noTattoos();
        P.brows('150,112,64', 1.3);
        P.tone('255,226,214');
        const m = o.twin ? -1 : 1;
        const X = (x) => 0.25 + (x - 0.25) * m;
        if (!o.twin) {
            // One brother wears the band across his eyes and three claws on the breast…
            P.stroke([[0.09, 0.142], [0.17, 0.136], [0.25, 0.142], [0.33, 0.136], [0.41, 0.142]], 0.044, WOAD, 0.86, 0.5);
            for (const x of [0.16, 0.2, 0.3, 0.345]) P.stroke([[x, 0.15], [x + 0.002, 0.185 + (x * 37 % 1) * 0.03]], 0.009, WOAD, 0.8, 0.5);
            for (let i = 0; i < 3; i++) P.stroke([[0.335 + i * 0.034, 0.625], [0.345 + i * 0.03, 0.69], [0.365 + i * 0.026, 0.75]], 0.015, WOAD, 0.85, 0.55);
        } else {
            // …the other has one half of his face and the arm under it blue.
            P.within(X(0.25) - (m < 0 ? 0 : 0.2), 0.03, 0.2, 0.31, () => { for (let i = 0; i < 9; i++) P.stroke([[0.262 + i * 0.019, 0.04], [0.26 + i * 0.02, 0.16], [0.258 + i * 0.017, 0.3]], 0.021, WOAD, 0.8, 0.5); });
            P.stroke([[0.12, 0.64], [0.2, 0.69], [0.3, 0.7], [0.4, 0.69], [0.48, 0.64]], 0.02, WOAD, 0.82, 0.55);
            P.stroke([[0.12, 0.675], [0.2, 0.73], [0.3, 0.745], [0.4, 0.73], [0.48, 0.675]], 0.012, WOAD, 0.8, 0.55);
        }
        // Rings round the arms, alike on both
        for (const [y0, y1] of [[0.1, 0.292], [0.312, 0.492]]) for (const [x, width] of [[0.672, 0.016], [0.7, 0.008], [0.79, 0.014], [0.815, 0.007]]) P.stroke([[x, y0], [x + 0.003, (y0 + y1) / 2], [x, y1]], width, WOAD, 0.84, 0.45);
        P.scar([[0.2, 0.83], [0.27, 0.86], [0.34, 0.87]], 0.005);
    },
    gorrun(P) {
        P.noTattoos();
        P.brows('150,146,140', 1.5);
        P.tone('150,104,82');
        P.tone('255,190,140', 'soft-light', 0.25);
        // Rows of raised dots: the marks of the men who keep the lamps
        const dot = (x, y, r = 0.0042) => { P.blob(x, y + 0.001, r * 1.6, r * 1.6, '30,14,8', 0.75, 0.3); P.blob(x, y, r * 0.95, r * 0.95, '150,98,72', 0.8, 0.4); };
        for (let i = 0; i < 9; i++) dot(0.25 + (i - 4) * 0.0165, 0.087 - 0.010 * Math.cos(((i - 4) / 4) * 1.4), 0.0038);
        for (const s of [-1, 1]) for (let r = 0; r < 3; r++) for (let i = 0; i < 9; i++) dot(0.30 + s * (0.026 + i * 0.0155), 0.645 + r * 0.017 + i * 0.0042, 0.0042);
        for (const y of [0.15, 0.2, 0.245, 0.36, 0.405, 0.45]) for (let i = 0; i < 5; i++) dot(0.655 + i * 0.013, y, 0.0036);
    },
    overseer(P) {
        P.noTattoos();
        // He wore the lash before he held it.
        const welts = [[[0.06, 0.70], [0.1, 0.74], [0.12, 0.80]], [[0.5, 0.69], [0.54, 0.75], [0.57, 0.80]], [[0.2, 0.80], [0.29, 0.83], [0.40, 0.835]], [[0.36, 0.66], [0.43, 0.70], [0.5, 0.715]], [[0.03, 0.80], [0.09, 0.84], [0.13, 0.9]], [[0.48, 0.84], [0.53, 0.88], [0.58, 0.9]]];
        P.brows('18,12,10', 1.3);
        P.eyes('10,7,7', 0.85);
        P.stubble('20,15,12', 0.5);
        P.tone('206,150,112');
        P.tone('255,196,130', 'soft-light', 0.3);
        for (const w of welts) P.scar(w, 0.0045, '214,150,116');
    },
    breaker(P) {
        P.noTattoos();
        P.brows('20,16,15', 1.2);
        P.eyes('12,10,12', 0.8);
        P.stubble('24,20,20', 0.55);
        P.tone('224,196,190');
        // A black hand laid over the breast, and bars down both arms
        for (let i = 0; i < 5; i++) P.stroke([[0.34 + i * 0.026, 0.71 - Math.abs(i - 2) * 0.008], [0.335 + i * 0.03, 0.655 + Math.abs(i - 2) * 0.012]], 0.017, '14,12,14', 0.9, 0.4);
        P.cloud(0.392, 0.735, 0.045, 0.022, '14,12,14', 0.85, 60);
        for (const [y0, y1] of [[0.1, 0.292], [0.312, 0.492]]) for (const x of [0.665, 0.69, 0.715]) P.stroke([[x, y0], [x, y1]], 0.011, '14,12,14', 0.86, 0.4);
        P.scar([[0.16, 0.64], [0.24, 0.70], [0.33, 0.79], [0.4, 0.86]], 0.007);
        P.scar([[0.42, 0.79], [0.36, 0.84], [0.28, 0.87]], 0.005);
    },
    enforcer(P) {
        P.noTattoos();
        // The headsman's red: across the eyes, down the brow, and both arms to the elbow
        const RED = '158,26,14';
        P.onSkin(() => { for (const y of [0.195, 0.405]) { P.cloud(0.86, y, 0.1, 0.12, '112,24,16', 0.32, 170); P.cloud(0.95, y, 0.07, 0.16, '104,20,14', 0.4, 110); } });
        P.stroke([[0.09, 0.143], [0.17, 0.137], [0.25, 0.143], [0.33, 0.137], [0.41, 0.143]], 0.036, RED, 0.88, 0.5);
        P.stroke([[0.25, 0.02], [0.2515, 0.07], [0.25, 0.122]], 0.02, RED, 0.82, 0.5);
        P.eyes('14,6,5', 0.6);
        P.brows('20,14,12', 1.3);
        P.stubble('20,15,13', 0.6);
        P.tone('202,148,116');
        // A cut for every head he has taken, told off in fives
        const five = (x, y) => {
            for (let i = 0; i < 4; i++) P.scar([[x + i * 0.0115, y], [x + i * 0.0115 + 0.001, y + 0.027]], 0.0026, '208,148,120');
            P.scar([[x - 0.007, y + 0.022], [x + 0.042, y + 0.005]], 0.0026, '208,148,120');
        };
        for (const [x, y] of [[0.345, 0.652], [0.405, 0.658], [0.352, 0.692], [0.412, 0.698], [0.212, 0.652], [0.152, 0.658], [0.205, 0.692]]) five(x, y);
        for (const y of [0.15, 0.19, 0.23, 0.36, 0.4, 0.44]) five(0.665, y);
    },
    captain(P) {
        P.noTattoos();
        P.brows('30,22,18', 1.2);
        P.tone('232,188,164');
    },
    barrow(P) {
        P.noTattoos();
        // Long dead: hollow cheeks and temples, the blood gone black in the veins, earth still on him.
        P.onSkin(() => {
            for (const s of [-1, 1]) { P.blob(0.25 + s * 0.085, 0.2, 0.034, 0.05, '30,40,36', 0.48, 0.1); P.blob(0.25 + s * 0.125, 0.1, 0.03, 0.035, '34,42,38', 0.5, 0.15); }
            P.cloud(0.3, 0.8, 0.26, 0.16, '58,74,52', 0.3, 110);
            for (const y of [0.195, 0.405]) { P.cloud(0.9, y, 0.12, 0.11, '26,30,24', 0.6, 150); P.cloud(0.72, y, 0.1, 0.09, '64,80,58', 0.3, 60); }
            const vein = (x, y, a, len, wide) => {
                const pts = [[x, y]];
                for (let l = 0; l < len; l += 0.012) {
                    a += (P.rnd() - 0.5) * 0.9;
                    x += Math.cos(a) * 0.012; y += Math.sin(a) * 0.012;
                    pts.push([x, y]);
                    if (P.rnd() < 0.2 && wide > 0.0018) vein(x, y, a + (P.rnd() < 0.5 ? 0.7 : -0.7), len * 0.5, wide * 0.6);
                }
                P.stroke(pts, wide, '22,34,38', 0.55, 0.5);
            };
            for (const [x, y, a, l] of [[0.3, 0.63, 2.4, 0.16], [0.3, 0.64, 0.7, 0.16], [0.2, 0.7, 1.9, 0.14], [0.4, 0.7, 1.2, 0.14], [0.3, 0.86, 1.2, 0.1], [0.08, 0.7, 1.2, 0.16], [0.53, 0.7, 1.9, 0.16]]) vein(x, y, a, l, 0.0032);
            for (const y of [0.15, 0.2, 0.25, 0.355, 0.405, 0.455]) vein(0.65, y, 0, 0.26, 0.0034);
            for (const s of [-1, 1]) vein(0.25 + s * 0.11, 0.06, s > 0 ? 2 : 1.1, 0.07, 0.002);
        });
        P.eyes('8,14,14', 0.95);
        P.brows('190,196,186', 1.5);
        P.tone('176,200,186');
        P.tone('120,180,160', 'soft-light', 0.3);
        // The wound that put him in the ground
        P.scar([[0.2, 0.65], [0.26, 0.7], [0.3, 0.76], [0.36, 0.83]], 0.009, '96,112,100');
        for (let i = 0; i < 6; i++) { const t = i / 5; P.scar([[0.198 + t * 0.14, 0.675 + t * 0.15], [0.222 + t * 0.14, 0.66 + t * 0.15]], 0.003, '70,60,48'); }
    },
};

/** Trousers and boots: a multiply colour for each man. */
const DYES = {
    malchor: { bottom: '92,66,56', shoes: '70,54,48' },
    reaver: { bottom: '120,126,146', shoes: '118,104,96' },
    gorrun: { bottom: '128,104,74', shoes: '86,70,58' },
    overseer: { bottom: '196,60,48', shoes: '150,96,62' },
    breaker: { bottom: '66,62,70', shoes: '58,54,58' },
    captain: { bottom: '80,96,128', shoes: '74,80,96' },
    barrow: { bottom: '62,74,68', shoes: '56,62,56' },
    enforcer: { bottom: '82,64,56', shoes: '66,52,44' },
};

/**
 * Called by the forge for each of the model's textures.
 * @param {Function} retouch createRetouchedTexture from characterForge.js
 */
export function paintWarlord(tex, preset, part, retouch) {
    const { who, twin } = read(preset);
    if (/body_mat/.test(part)) return retouch(tex, `${preset}_skin`, (ctx, w, h) => SKINS[who](painter(ctx, w, h, 3 + twin), { twin }));
    const dye = /bottom/.test(part) ? DYES[who].bottom : /shoes/.test(part) ? DYES[who].shoes : null;
    if (!dye) return tex;
    return retouch(tex, `${preset}_${/bottom/.test(part) ? 'bottom' : 'shoes'}`, (ctx, w, h) => {
        ctx.globalCompositeOperation = 'multiply';
        ctx.fillStyle = `rgb(${dye})`;
        ctx.fillRect(0, 0, w, h);
        ctx.globalCompositeOperation = 'source-over';
    });
}

// =============================================================================
// The men
// =============================================================================

let emberTex = null;
/** Cracks of fire in burnt skin, drawn where the burns are on the body's texture. */
function emberSkin() {
    if (emberTex) return emberTex;
    const c = document.createElement('canvas');
    c.width = c.height = 1024;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.lineCap = 'round';
    const rnd = dice(17);
    const crawl = (x, y, a, len, wide, box) => {
        while (len > 0) {
            const step = 4 + rnd() * 8;
            a += (rnd() - 0.5) * 1.1;
            const nx = x + Math.cos(a) * step, ny = y + Math.sin(a) * step;
            if (nx < box[0] || nx > box[2] || ny < box[1] || ny > box[3]) return;
            for (const [k, colour] of [[6, 'rgba(255,60,8,0.10)'], [2.4, 'rgba(255,96,20,0.32)'], [1, 'rgba(255,206,130,0.95)']]) {
                ctx.strokeStyle = colour;
                ctx.lineWidth = wide * k;
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.lineTo(nx, ny);
                ctx.stroke();
            }
            if (rnd() < 0.24 && wide > 0.7) crawl(nx, ny, a + (rnd() < 0.5 ? 1 : -1) * (0.5 + rnd() * 0.8), len * 0.55, wide * 0.65, box);
            x = nx; y = ny; len -= step;
        }
    };
    // left arm, shoulder and breast; the right hand and wrist
    const LEFT = [618, 104, 1000, 300], RIGHT = [740, 320, 1000, 500], BREAST = [345, 622, 545, 800];
    for (let i = 0; i < 12; i++) crawl(630 + i * 22, 130 + rnd() * 150, rnd() * TAU, 150, 1.9, LEFT);
    for (let i = 0; i < 6; i++) crawl(770 + i * 18, 350 + rnd() * 120, rnd() * TAU, 110, 1.6, RIGHT);
    for (let i = 0; i < 7; i++) crawl(385 + i * 20, 660 + rnd() * 90, rnd() * TAU, 110, 1.7, BREAST);
    emberTex = new THREE.CanvasTexture(c);
    emberTex.colorSpace = THREE.SRGBColorSpace;
    emberTex.flipY = false;
    return emberTex;
}

const GRIP = 0.42;                          // how far apart this body's hands sit on a haft, in rig units
// His forearm as it is, without the room a sleeve or a bracer needs: as FOREARM in knightArmor.js.
const BARE_FOREARM = [[0.52, 1.416, -0.097, 0.062, 0.070], [0.60, 1.4205, -0.0885, 0.0575, 0.0675], [0.69, 1.428, -0.0925, 0.0405, 0.054]];
const EYE = [0.0305, 1.6475, 0.112];            // the middle of his left eye
const CANDLES = 9;
const candleHeight = (i) => 0.034 + ((i * 5) % 7) * 0.0072;
const HOOK = [0.405, 1.83, -0.125];         // where a lamp hangs on the yoke, on his left

const DESIGNS = {
    // --- HADRAK: a body of his own (Hadrak_Meshy.glb) that came with its armour; his crown, cloak and sword are made here ---
    ravager: {
        ownBody: true,
        cut(T) {
            // A hoop of black iron driven down on his skull, and nine blades standing on it with fire behind them
            const set = T.set();
            const ringAt = (a, y, o, wide = 0) => o.set(Math.sin(a) * (0.0835 + wide), y + 0.011 * Math.cos(a), -0.0125 + Math.cos(a) * (0.1 + wide));
            const hoop = (t, u, o) => ringAt((u - 0.5) * TAU, lerp(1.708, 1.652, t), o, 0.004 + 0.004 * Math.sin(Math.PI * t));
            set.add(surface(hoop, 4, 64, { closed: true, uRep: 6, vRep: 0.5 }), 'iron');
            set.edge(hoop, 0, 0.0058, 'trim', 64);
            set.edge(hoop, 1, 0.0066, 'trim', 64);
            for (let i = 0; i < 9; i++) {
                const a = (i / 9) * TAU;
                const h = [0.2, 0.105, 0.15, 0.095, 0.13, 0.13, 0.095, 0.15, 0.105][i];
                const broad = i % 2 ? 0.021 : 0.027;
                const lean = (t) => 0.006 + 0.075 * t - 0.056 * t * t;                 // out, and in again at the point
                const blade = (t, u, o) => {
                    const wide = broad * (1 - t) ** 0.72 * (1 + 0.42 * bump(t, 0.3, 0.17));
                    return ringAt(a + ((u - 0.5) * 2 * wide) / 0.092, 1.698 + h * t, o, lean(t) + 0.0085 * (1 - Math.abs(2 * u - 1)) * (1 - t));
                };
                set.add(surface(blade, 12, 4), 'iron');
                for (const u of [0, 1]) set.edge(blade, u, 0.0021, 'trim', 12, true);
                if (h > 0.12) set.bar([0.12, 0.3, 0.5, 0.68, 0.82].map((t) => ringAt(a, 1.698 + h * t, V(0, 0, 0), lean(t) + 0.0088 * (1 - t))), (t) => 0.0034 * Math.min(1, t * 6) * (1 - t * 0.8) + 0.0004, 'hot');
                // Between the blades a coal set in iron, or a stud
                if (i % 2) set.prim(new THREE.SphereGeometry(0.0058, 10, 8), 'hot', ringAt(a, 1.68, V(0, 0, 0), 0.0085), [0, a, 0], [1, 1.3, 0.6]);
                if (i % 2) set.prim(new THREE.TorusGeometry(0.0078, 0.0026, 8, 18), 'trim', ringAt(a, 1.68, V(0, 0, 0), 0.0088), [0, a, 0], [1, 1.3, 1]);
                set.prim(new THREE.SphereGeometry(0.0076, 10, 8), 'trim', ringAt(a + TAU / 18, 1.68, V(0, 0, 0), 0.0105), [0, a + TAU / 18, 0], [1, 1, 0.6]);
            }
            T.on('head', set);
            // The rolled edge of the cloak, under the fur
            const roll = T.set();
            roll.bar(capeLine(DESIGNS.ravager.cape).map((p) => p.add(V(0, 0.009, 0.006))), (t) => 0.023 * Math.min(1, 0.35 + t * 6, 0.35 + (1 - t) * 6), 'leather', 12);
            T.on('spine2', roll);
        },
        mats: () => ({
            ...hair('mane', 0x3d3430, { roughness: 0.8, sheen: 0.4 }), leather: leather(0x33201a), iron: iron(0x3a353a, 0.46), trim: iron(0x8a6a55, 0.4),
            hot: new THREE.MeshBasicMaterial({ fog: false, toneMapped: false }),
        }),
        weapon: (kit) => buildRuin(kit, { grip: 0.44 }),
        cape: {
            line: [[0.262, 1.446, -0.13], [0.2, 1.462, -0.172], [0.1, 1.476, -0.19], [0, 1.48, -0.188], [-0.1, 1.476, -0.19], [-0.2, 1.462, -0.172], [-0.262, 1.446, -0.13]],
            length: 1.24, flare: 2.15, cover: 0.03, fur: 'mane',
            cloth: { hex: 0x2c2324, trim: 0x7a2c18, lining: 0x560f08, rag: 1, seed: 33, ember: 0xff5a14 },
        },
        extras: (hang) => crownFires(hang),
        tick(f, m) {
            const breath = 0.8 + 0.2 * Math.sin(fireClock.value * 2.7);
            const heat = f.state === 'DEAD' ? 0.06 : (f.enraged ? 1.5 : 1) * breath;
            m.hot.color.set(0xff5a14).multiplyScalar(0.12 + 1.9 * heat);
            for (const c of m.cape) c.emissiveIntensity = 1.5 * heat;
        },
    },
    // --- MALCHOR: bald, black-bearded, burnt; one spiked shoulder of scorched iron ---------------------------
    malchor: {
        hide: /hair|moustache|earring/,
        build: { shapes: [['spine', [0.95, 1, 0.94]], ['spine2', [1.09, 1, 1.07]], ['leftarm', [1.06, 1, 1.06]], ['rightarm', [1.06, 1, 1.06]]] },
        cut(T) {
            beard(T, 'beard', { len: 0.185, wide: 1.5, count: 210, moustache: 1.15 });
            T.overlay((u, v) => (u > 0.6 && v > 0.1 && v < 0.5) || (u > 0.33 && u < 0.56 && v > 0.6 && v < 0.79), 0.0012, 'ember');
            pauldron(T, { only: 'left', spikes: 5, lames: 3, size: 1.14, trim: 'rim', seam: 'hot' });
            strap(T, V(0.02, 1.29, -0.045), V(0.15, 0.2, 0).multiplyScalar(1.05), V(0, 0, 0.2), { studs: 26 });
            strap(T, V(0.0, 1.285, -0.045), V(0.26, 0.015, 0), V(0, 0, 0.21), { width: 0.034, studs: 22 });
            bracers(T, { trim: 'rim', ribs: 2, rib: 'under' });
            belt(T, {
                high: 0.05, pad: 0.038, studs: 26, trim: 'rim',
                buckle(set, z) {
                    // A furnace door
                    set.prim(new THREE.CylinderGeometry(0.066, 0.072, 0.024, 8), 'iron', V(0, 1.045, z + 0.012), [Math.PI / 2, 0, 0]);
                    set.prim(new THREE.CylinderGeometry(0.044, 0.044, 0.012, 20), 'hot', V(0, 1.045, z + 0.021), [Math.PI / 2, 0, 0]);
                    for (let i = -2; i <= 2; i++) set.prim(new THREE.BoxGeometry(0.0085, 0.1 - Math.abs(i) * 0.012, 0.012), 'iron', V(i * 0.018, 1.045, z + 0.029));
                },
            });
            skirt(T, { len: 0.36, strips: 15, tip: 'iron' });
            greaves(T, { trim: 'rim' });
        },
        mats: () => ({
            ...hair('beard', 0x3a2a22), leather: leather(0x5a3826), leatherDark: leather(0x2c1a12), iron: iron(0x565049, 0.52), under: iron(0x2f2a27, 0.6), rim: iron(0x80766c, 0.4),
            hot: new THREE.MeshBasicMaterial({ fog: false, toneMapped: false }),
            ember: new THREE.MeshBasicMaterial({ map: emberSkin(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }),
        }),
        weapon: (kit) => buildFirebrand(kit, { grip: GRIP, size: 1.12 }),
        tick(f, m) {
            const heat = f.state === 'DEAD' ? 0.1 : (f.enraged ? 2.4 : 1.3) * (0.82 + 0.18 * Math.sin(fireClock.value * 3.1));
            m.ember.color.setScalar(heat);
            m.hot.color.set(0xff4e10).multiplyScalar(0.2 + heat);
        },
    },

    // --- MALCHOR, ON TRIAL: the same man on a generated body of his own (Malchor_Meshy.glb), which came with its
    // armour. stages.js says when he is the one who comes. The fire in his iron is painted on the body itself.
    burner: {
        ownBody: true,
        build: { shapes: [['spine2', [1.05, 1, 1.05]], ['neck', [1 / 1.05, 1, 1 / 1.05]], ['leftarm', [1.1, 1, 1.1]], ['rightarm', [1.1, 1, 1.1]], ['leftupleg', [1.1, 1, 1.1]], ['rightupleg', [1.1, 1, 1.1]], ['leftleg', [1.1, 1, 1.1]], ['rightleg', [1.1, 1, 1.1]], ['leftpauldron', [1.05, 1.05, 1.05]], ['leftpauldronlow', [1.07, 1.07, 1.07]]] },
        cut() {},
        mats: () => ({}),
        weapon: (kit) => buildFirebrand(kit, { grip: GRIP, size: 1.0 }),
        tick(f, m) {
            const heat = f.state === 'DEAD' ? 0.08 : (f.enraged ? 1.9 : 1) * (0.84 + 0.16 * Math.sin(fireClock.value * 3.1));
            m.body.emissiveIntensity = 1.6 * heat;
        },
    },

    // --- THE TWIN REAVERS: fair, braided, painted blue, a pelt over one shoulder each -------------------------
    reaver: {
        hide: /earring/,
        tint: { hair: 0xd8b27a, moustache: 0xc79a5e },
        build: { shapes: [['spine', [0.92, 1, 0.92]], ['spine2', [1.12, 1, 1.07]]] },
        cut(T, { twin }) {
            const s = twin ? -1 : 1;
            beard(T, 'beard', { len: twin ? 0.16 : 0.12, wide: 1.25, fork: twin ? 0 : 1.2, count: 190, seed: 3 + twin, moustache: 0.9 });
            pelt(T, 'fur', { seed: 9 + twin, only: s });
            strap(T, V(0.02 * s, 1.29, -0.045), V(0.155 * s, 0.205, 0), V(0, 0, 0.2), { width: 0.05, studs: 24, stud: 'trim' });
            const boss = T.set();
            boss.prim(new THREE.CylinderGeometry(0.058, 0.066, 0.02, 28), 'iron', V(0.015 * s, 1.295, 0.135), [Math.PI / 2 - 0.05, 0, 0]);
            boss.prim(new THREE.SphereGeometry(0.03, 16, 12), 'trim', V(0.015 * s, 1.295, 0.146), [0, 0, 0], [1, 1, 0.5]);
            boss.prim(new THREE.TorusGeometry(0.05, 0.006, 8, 28), 'trim', V(0.015 * s, 1.295, 0.146));
            T.on('spine1', boss);
            bracers(T, { mat: 'leather', ribs: 3 });
            belt(T, {
                high: 0.042, studs: 22, stud: 'trim', trim: 'iron',
                buckle(set, z) {
                    set.prim(new THREE.TorusGeometry(0.05, 0.011, 10, 26), 'trim', V(0, 1.045, z + 0.012), [0, 0, 0], [1, 1, 0.8]);
                    set.prim(new THREE.SphereGeometry(0.033, 16, 12), 'iron', V(0, 1.045, z + 0.008), [0, 0, 0], [1, 1, 0.5]);
                },
            });
            skirt(T, { len: 0.26, strips: 13, width: 0.086, mat: 'hide', studs: 'trim' });
            // Pelts bound round the calves
            const p = new THREE.Vector3(), row = [];
            for (const [side, sign] of [['left', 1], ['right', -1]]) {
                const cuff = T.set();
                addColoured(cuff, cards(150, (i, rnd) => {
                    const a = rnd() * TAU, y = 0.395 + rnd() * 0.075;
                    const [cx, cz, rx, rz] = lookup(SHIN, y, row);
                    p.set(sign * cx + rx * Math.sin(a), y, cz + rz * Math.cos(a));
                    const out = V(Math.sin(a), 0, Math.cos(a));
                    return { at: p, out, dir: V(Math.sin(a) * 0.5 + (rnd() - 0.5) * 0.4, -0.8, Math.cos(a) * 0.5 + (rnd() - 0.5) * 0.4), len: 0.07 + rnd() * 0.04, wide: 0.036, hang: 0.6, curl: 0.3, tone: 0.5 + rnd() * 0.75 };
                }, { seed: 31, segs: 3, root: 0.35 }), 'furLock');
                for (const y of [0.462, 0.43]) cuff.edge((t, u, out) => { const a = u * TAU; const [cx, cz, rx, rz] = lookup(SHIN, y + 0.004 * Math.sin(a), row); return out.set(sign * cx + (rx + 0.012) * Math.sin(a), y, cz + (rz + 0.012) * Math.cos(a)); }, 0, 0.0065, 'leather', 28);
                T.on(`${side}leg`, cuff);
            }
        },
        mats: () => ({
            ...hair('beard', 0xb08348), ...hair('fur', 0xa89e90, { roughness: 0.8, sheen: 0.4 }), leather: leather(0x553c2a), leatherDark: leather(0x2b221c), hide: leather(0x6b5846), iron: iron(0x8a97aa, 0.42), trim: gilt(0xc2cedd, 0.3),
        }),
        weapon: (kit, { twin }) => buildReaverAxe(kit, { twin, grip: GRIP, size: 1.12 }),
    },

    // --- GORRUN: the oldest of them; a crown of candles, a grey beard, lamps on a yoke ---------------------------
    gorrun: {
        hide: /hair|moustache|earring/,
        build: { shapes: [['spine', [1.04, 1, 1.08]], ['spine2', [1.02, 1, 0.98]], ['leftarm', [1.08, 1, 1.08]], ['rightarm', [1.08, 1, 1.08]]] },
        cut(T) {
            beard(T, 'beard', { len: 0.24, wide: 1.35, count: 240, seed: 8, moustache: 1.25 });
            // Candle crown: an iron ring on the brow with candles burning down on it
            const crown = T.set();
            const ringAt = (a, out, up = 0, wide = 0) => { const r = skull(a, 0.098, 0.121, 0.108) + wide; return out.set(Math.sin(a) * r, 1.706 + up - 0.012 * Math.cos(a), HEAD_Z + Math.cos(a) * r); };
            const band = (t, u, out) => ringAt((u - 0.5) * TAU, out, lerp(0.021, -0.021, t));
            crown.add(surface(band, 2, 44, { closed: true, uRep: 3, vRep: 0.3 }), 'iron');
            crown.edge(band, 0, 0.0045, 'trim', 44);
            crown.edge(band, 1, 0.0045, 'trim', 44);
            const p = new THREE.Vector3();
            const rnd = dice(41);
            for (let i = 0; i < CANDLES; i++) {
                const a = (i / CANDLES) * TAU;
                const h = candleHeight(i);
                ringAt(a, p, 0.016, 0.012);
                crown.prim(new THREE.CylinderGeometry(0.021, 0.012, 0.014, 12), 'iron', p.clone());
                crown.prim(new THREE.CylinderGeometry(0.0125, 0.0145, h, 10), 'wax', V(p.x, p.y + h / 2, p.z));
                for (let k = 0; k < 4; k++) {
                    const b = rnd() * TAU, l = 0.012 + rnd() * 0.03;
                    crown.prim(new THREE.SphereGeometry(0.0046, 6, 5), 'wax', V(p.x + Math.cos(b) * 0.0135, p.y + h - l * 0.6, p.z + Math.sin(b) * 0.0135), [0, 0, 0], [1, l / 0.0046 / 2.4, 1]);
                }
            }
            T.on('head', crown);
            // Yoke: an iron frame on his back, its two arms bent out over the shoulders to carry the lamps
            const yoke = T.set();
            const back = trunkRing(1.34, Math.PI, 0.03, new THREE.Vector3());
            for (const s of [-1, 1]) {
                yoke.bar([V(s * 0.045, 1.17, back.z + 0.03), V(s * 0.07, 1.36, back.z - 0.012), V(s * 0.13, 1.60, back.z - 0.015), V(s * 0.21, 1.80, back.z + 0.02), V(s * 0.31, 1.875, back.z + 0.06), V(...HOOK.map((v, i) => (i ? v : s * v)))], (t) => lerp(0.019, 0.011, t), 'iron', 10);
                yoke.prim(new THREE.TorusGeometry(0.02, 0.0055, 8, 16), 'trim', V(s * HOOK[0], HOOK[1] - 0.012, HOOK[2]), [0, Math.PI / 2, 0]);
                for (const [y, r] of [[1.17, 0.026], [1.6, 0.024]]) yoke.prim(new THREE.SphereGeometry(r, 12, 9), 'trim', V(s * (y < 1.3 ? 0.045 : 0.13), y, y < 1.3 ? back.z + 0.03 : back.z - 0.015));
            }
            for (const y of [1.24, 1.45]) yoke.bar([V(-0.085, y, back.z - 0.004), V(0, y, back.z - 0.014), V(0.085, y, back.z - 0.004)], 0.014, 'iron', 8);
            const pad = (t, u, out) => { trunkRing(lerp(1.43, 1.2, t), Math.PI + (u - 0.5) * 0.95, 0.018 + 0.012 * Math.sin(Math.PI * t), out); return out; };
            yoke.add(surface(pad, 5, 10, { uRep: 1.5, vRep: 1.5 }), 'leather');
            yoke.edge(pad, 0, 0.0065, 'trim', 12); yoke.edge(pad, 1, 0.0065, 'trim', 12); yoke.edge(pad, 0, 0.0065, 'trim', 8, true); yoke.edge(pad, 1, 0.0065, 'trim', 8, true);
            T.on('spine2', yoke);
            for (const s of [-1, 1]) strap(T, V(s * 0.115, 1.36, -0.05), V(0.02 * s, 0.2, 0), V(0, 0, 0.19), { width: 0.046, studs: 20, stud: 'trim' });
            bracers(T, { mat: 'leather', trim: 'trim', ribs: 1, rib: 'trim' });
            armRings(T, [0.34, 0.36], 'iron', 0.007);
            belt(T, {
                high: 0.05, studs: 24, stud: 'trim', trim: 'trim',
                buckle(set, z) {
                    set.prim(new THREE.BoxGeometry(0.1, 0.085, 0.02), 'trim', V(0, 1.045, z + 0.012));
                    set.prim(new THREE.SphereGeometry(0.026, 16, 12), 'glow', V(0, 1.045, z + 0.02), [0, 0, 0], [1, 1.2, 0.5]);
                },
            });
            hanging(T, { len: 0.58, width: 0.27, mat: 'apron', trim: 'leatherDark' });
            skirt(T, { len: 0.24, strips: 13, width: 0.082, studs: 'trim' });
            greaves(T, { knee: false, mat: 'leather', trim: 'trim' });
        },
        mats: (kit) => ({
            ...hair('beard', 0x9b958c), leather: leather(0x5c3a22), leatherDark: leather(0x2e1c10), apron: leather(0x7a4e2a, 0.62), iron: iron(0x45423f, 0.5),
            trim: gilt(0xb98336, 0.34), wax: new THREE.MeshStandardMaterial({ color: 0xb59a62, roughness: 0.5, emissive: 0x3a1c06, emissiveIntensity: 0.4 }), glow: kit.glow(0xffa030, 1.8),
        }),
        weapon: (kit) => buildBeaconMaul(kit, { grip: GRIP, size: 1.12 }),
        extras: (hang, mats) => lampFires(hang, mats),
    },

    // --- KASHAR: a pointed helm, a veil of mail, a broad gold collar; the whip ------------------------------------
    overseer: {
        hide: /hair|moustache|earring/,
        build: { shapes: [['spine', [0.9, 1, 0.9]], ['spine2', [1.15, 1, 1.1]], ['leftarm', [1.04, 1, 1.04]], ['rightarm', [1.04, 1, 1.04]]] },
        cut(T) {
            const rim = (A) => lerp(1.672, 1.628, smooth(48, 104, A));
            const fn = helmFn({ rx: 0.110, front: 0.130, back: 0.117, high: 0.1, point: 0.085, waist: 1.684, rim });
            const helm = T.set();
            helm.add(surface(fn, 16, 56, { closed: true, uRep: 3, vRep: 1 }), 'iron');
            helm.edge(fn, 1, 0.009, 'trim', 64);
            for (let i = 0; i < 8; i++) helm.edge(fn, (i + 0.5) / 8, 0.0042, 'trim', 14, true, 0.06, 0.96);
            const peak = 1.684 + 0.1 + 0.085;
            helm.prim(new THREE.ConeGeometry(0.009, 0.1, 10), 'trim', V(0, peak + 0.045, HEAD_Z - 0.002));
            helm.prim(new THREE.SphereGeometry(0.017, 14, 10), 'trim', V(0, peak - 0.002, HEAD_Z - 0.002));
            helm.prim(new THREE.SphereGeometry(0.0175, 16, 12), 'stone', V(0, 1.706, HEAD_Z + 0.129), [0, 0, 0], [0.9, 1.3, 0.6]);
            helm.prim(new THREE.TorusGeometry(0.0185, 0.0045, 8, 20), 'trim', V(0, 1.706, HEAD_Z + 0.127), [0, 0, 0], [0.95, 1.3, 1]);
            // Veil of gilded mail: the eyes are all that shows
            const veil = (t, u, out) => {
                const a = (u - 0.5) * TAU;
                const A = Math.abs(a) / D2R;
                const top = lerp(1.612, 1.664, smooth(38, 62, A));
                const dag = 0.5 + 0.5 * Math.cos(a * 14);
                const y = lerp(top, 1.43 + 0.03 * dag + 0.028 * smooth(60, 120, A), t);
                const k = t * t;
                const r = skull(a, 0.103 + 0.034 * k, 0.139 + 0.012 * k, 0.112 + 0.04 * k) + 0.005 * Math.sin(a * 14) * t;
                return out.set(Math.sin(a) * r, y, HEAD_Z + Math.cos(a) * r);
            };
            helm.add(surface(veil, 10, 112, { closed: true, uRep: 9, vRep: 2.4 }), 'mail');
            helm.edge(veil, 0, 0.0052, 'trim', 72);
            T.on('head', helm);
            collar(T, {});
            for (const s of [-1, 1]) strap(T, V(0.005 * s, 1.24, -0.045), V(0.165 * s, 0.17, 0), V(0, 0, 0.2), { width: 0.036, pad: 0.006, studs: 26, stud: 'trim' });
            const boss = T.set();
            boss.prim(new THREE.TorusGeometry(0.037, 0.0085, 10, 26), 'trim', V(0, 1.24, 0.134));
            boss.prim(new THREE.SphereGeometry(0.02, 14, 10), 'stone', V(0, 1.24, 0.134), [0, 0, 0], [1, 1, 0.5]);
            T.on('spine1', boss);
            armRings(T, [0.32, 0.342, 0.364], 'trim', 0.0085);
            bracers(T, { mat: 'trim', trim: 'iron', ribs: 2, rib: 'iron' });
            belt(T, {
                y: 1.05, high: 0.044, mat: 'sash', pad: 0.032, trim: 'trim',
                buckle(set, z) {
                    set.prim(new THREE.CylinderGeometry(0.05, 0.056, 0.016, 30), 'trim', V(0, 1.05, z + 0.01), [Math.PI / 2, 0, 0]);
                    set.prim(new THREE.SphereGeometry(0.024, 16, 12), 'stone', V(0, 1.05, z + 0.018), [0, 0, 0], [1, 1, 0.5]);
                    // The keys of every cage on the road, on one ring at his hip
                    const at = trunkRing(1.0, 1.15, 0.06, new THREE.Vector3());
                    set.prim(new THREE.TorusGeometry(0.036, 0.0042, 8, 24), 'iron', V(at.x, at.y - 0.02, at.z), [0, 1.15, 0]);
                    for (let i = 0; i < 5; i++) {
                        const k = (i - 2) * 0.32;
                        const base = V(at.x + Math.sin(k) * 0.034 * Math.cos(1.15), at.y - 0.02 - Math.cos(k) * 0.036, at.z - Math.sin(k) * 0.034 * Math.sin(1.15));
                        set.prim(new THREE.CylinderGeometry(0.0038, 0.0038, 0.075, 6), 'iron', V(base.x, base.y - 0.036, base.z), [0, 0, k * 0.4]);
                        set.prim(new THREE.BoxGeometry(0.018, 0.012, 0.005), 'iron', V(base.x + 0.008, base.y - 0.068, base.z), [0, 1.15, 0]);
                    }
                },
            });
            hanging(T, { len: 0.56, width: 0.21, mat: 'sash', trim: 'trim' });
            hanging(T, { len: 0.5, width: 0.24, mat: 'sash', trim: 'trim', behind: true });
            greaves(T, { mat: 'trim', trim: 'iron' });
        },
        mats: (kit) => ({
            iron: iron(0x54423c, 0.42), under: iron(0x2e2422, 0.5), trim: gilt(0xd49a3a, 0.28), mail: mail(0xd2a658),
            leather: leather(0x4a2418), sash: cloth(0x8e1616), stone: kit.pbr(0x8e1410, 0.16, 0.25, 0x500804, 0.5),
        }),
        weapon: (kit, { size }) => buildFireWhip(kit, { scale: size }),
    },

    // --- KORVATH: a closed helm wearing a broken crown, black and gold shoulders, the flail --------------------------
    breaker: {
        hide: /hair|moustache|earring/,
        build: { head: 0.92, shapes: [['spine', [0.97, 1, 0.95]], ['spine2', [1.12, 1, 1.1]], ['leftarm', [1.06, 1, 1.06]], ['rightarm', [1.06, 1, 1.06]]] },
        cut(T) {
            const rim = (A) => 1.497 + 0.030 * smooth(10, 60, A) + 0.012 * smooth(90, 150, A);
            const fn = helmFn({ rx: 0.119, front: 0.150, back: 0.126, waist: 1.742, high: 0.052, rim, flare: (A, y) => -0.10 * smooth(1.70, 1.50, y) * smooth(80, 20, A) });
            const helm = T.set();
            helm.add(surface(fn, 18, 60, { closed: true, uRep: 3, vRep: 1.2 }), 'iron');
            helm.edge(fn, 1, 0.0078, 'trim', 64);
            const at = (a, y, out, off = 0) => {
                const u = a / TAU + 0.5;
                const t = 0.5 + 0.5 * clamp01((1.742 - y) / (1.742 - rim(Math.abs(a) / D2R)));
                fn(t, u, out);
                out.x += Math.sin(a) * off;
                out.z += Math.cos(a) * off;
                return out;
            };
            // Eye slits, dark, in a raised gold cross
            for (const s of [-1, 1]) {
                const slit = [];
                const lip = [[], []];
                for (let i = 0; i <= 12; i++) {
                    const a = s * lerp(7, 60, i / 12) * D2R;
                    slit.push(at(a, 1.655, new THREE.Vector3(), 0.0005));
                    lip[0].push(at(a, 1.668, new THREE.Vector3(), 0.002));
                    lip[1].push(at(a, 1.642, new THREE.Vector3(), 0.002));
                }
                helm.add(T.kit.tube(slit, () => 0.0085, null, 24, 8, 0.4, 1).geometry, 'dark');
                for (const l of lip) helm.bar(l, 0.0052, 'trim', 7);
                for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) helm.prim(new THREE.SphereGeometry(0.0052, 8, 6), 'dark', at(s * (16 + c * 9 + (r % 2) * 4) * D2R, 1.605 - r * 0.022, new THREE.Vector3(), 0.0005), [0, 0, 0], [1, 1, 0.6]);
            }
            const spine = [];
            for (let i = 0; i <= 10; i++) spine.push(at(0, lerp(1.742, 1.505, i / 10), new THREE.Vector3(), 0.003));
            helm.bar(spine, 0.0105, 'trim', 8);
            // The crown he took, jammed down over the iron; half its points are gone
            const crownAt = (a, y, out, wide = 0.006) => { const r = skull(a, 0.119, 0.150, 0.126) + wide; return out.set(Math.sin(a) * r, y, HEAD_Z - 0.002 + Math.cos(a) * r); };
            const bandFn = (t, u, out) => crownAt((u - 0.5) * TAU, lerp(1.748, 1.708, t), out, 0.0065);
            helm.add(surface(bandFn, 2, 60, { closed: true, uRep: 6, vRep: 0.4 }), 'crown');
            helm.edge(bandFn, 0, 0.005, 'crown', 60);
            helm.edge(bandFn, 1, 0.005, 'crown', 60);
            const tall = [1, 0.42, 0.9, 0.22, 1.05, 0.55, 0.95, 0.3, 0.8, 1];
            tall.forEach((k, i) => {
                const a = ((i + 0.5) / tall.length) * TAU;
                const h = 0.115 * k;
                const broken = k < 0.6;
                // Two faces that meet in a ridge, so a point catches the light along its middle
                const fnS = (t, u, out) => {
                    const half = 0.034 * (broken ? 1 - 0.35 * t : 1 - t * 0.96);
                    const y = 1.742 + h * t * (broken ? 1 + 0.35 * Math.sin(u * 9 + i) * t : 1);
                    return crownAt(a + ((u - 0.5) * 2 * half) / 0.13, y, out, 0.0065 + 0.02 * t * t + 0.007 * (1 - Math.abs(2 * u - 1)) * (1 - t));
                };
                helm.add(surface(fnS, 5, 4), 'crown');
                if (i % 2 === 0 && !broken) helm.prim(new THREE.SphereGeometry(0.0085, 10, 8), 'stone', crownAt(a, 1.728, new THREE.Vector3(), 0.012), [0, a, 0], [1, 1.2, 0.6]);
            });
            T.on('head', helm);
            // Gorget
            const gorget = T.set();
            const gFn = (t, u, out) => {
                const a = (u - 0.5) * TAU, c = Math.cos(a), s = Math.sin(a);
                const front = c > 0;
                const k = Math.abs(c) ** 1.4;
                return out.set(lerp(0.122, 0.205, t) * s, lerp(1.545 - (front ? 0.05 : -0.015) * k, 1.478 - (front ? 0.115 : 0.07) * k, t) + 0.018 * Math.sin(Math.PI * t), lerp(-0.038 + 0.118 * c, -0.058 + (front ? 0.172 : 0.158) * c, t));
            };
            const worn = T.hug(surface(gFn, 6, 56, { closed: true, uRep: 3, vRep: 0.5 }), 0.014, { least: true });
            gorget.add(worn, 'iron');
            const wornAt = (t, u, out) => out.fromBufferAttribute(worn.attributes.position, Math.round(t * 6) * 57 + Math.round(u * 56));
            gorget.edge(gFn, 0, 0.0075, 'trim', 56);
            gorget.edge(wornAt, 1, 0.0075, 'trim', 56);
            T.on('spine2', gorget);
            pauldron(T, { spikes: 3, lames: 3, size: 1.2, spike: 'trim' });
            bracers(T, { ribs: 2, rib: 'trim' });
            belt(T, {
                high: 0.055, pad: 0.038, studs: 0, trim: 'trim',
                buckle(set, z) {
                    set.prim(new THREE.CylinderGeometry(0.07, 0.076, 0.022, 6), 'trim', V(0, 1.045, z + 0.012), [Math.PI / 2, 0, 0]);
                    set.prim(new THREE.SphereGeometry(0.036, 18, 12), 'iron', V(0, 1.045, z + 0.02), [0, 0, 0], [1, 1, 0.6]);
                    set.prim(new THREE.SphereGeometry(0.015, 12, 10), 'stone', V(0, 1.045, z + 0.04));
                    // Three lesser crowns hang from his belt
                    for (const [a, size, m] of [[0.95, 0.052, 'crown'], [-0.95, 0.058, 'rim'], [-1.75, 0.05, 'crown']]) {
                        const at2 = trunkRing(0.98, a, 0.075, new THREE.Vector3());
                        const tilt = [0.25, a, 0.2 * Math.sign(a)];
                        set.prim(new THREE.CylinderGeometry(size, size * 1.02, 0.02, 24, 1, true), m, at2.clone(), tilt);
                        for (let i = 0; i < 7; i++) {
                            const b = (i / 7) * TAU;
                            const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...tilt));
                            const o = V(Math.sin(b) * size, 0.025, Math.cos(b) * size).applyQuaternion(q).add(at2);
                            set.prim(new THREE.ConeGeometry(0.0085, 0.034, 5), m, o, tilt);
                        }
                    }
                },
            });
            skirt(T, { len: 0.34, strips: 11, width: 0.118, mat: 'iron', below: 'under', trim: 'trim', studs: 'trim', pad: 0.034 });
            hanging(T, { len: 0.52, width: 0.17, mat: 'cloth', trim: 'trim', pad: 0.074 });
            greaves(T, {});
        },
        mats: (kit) => ({
            iron: iron(0x44434c, 0.4), under: iron(0x2a2930, 0.5), rim: iron(0x9aa0a8, 0.4), trim: gilt(0xd9a544, 0.36), crown: gilt(0xe6b64e, 0.52, 0.03), ...hair('fur', 0x4a4448, { roughness: 0.8, sheen: 0.45 }),
            leather: leather(0x2c2022), cloth: cloth(0x4a1018), stone: kit.pbr(0xb01020, 0.14, 0.2, 0x6a0810, 0.7), dark: new THREE.MeshBasicMaterial({ color: 0x040304 }),
        }),
        weapon: (kit, { size }) => buildChainFlail(kit, { grip: GRIP, size: 1.1, scale: size }),
        cape: { pad: 0.05, span: 63, length: 1.16, flare: 1.85, cover: 0.03, cloth: { hex: 0x2a2630, trim: 0xb8862e, lining: 0x5a1420, rag: 0.55, seed: 11 }, fur: 'fur' },
    },

    // --- ZERETH: the ford's champion. A crested, open-faced helm, blue steel on his trunk and legs, his arms bare ------
    captain: {
        hide: /hair|moustache|earring/,
        build: { head: 0.94, shapes: [['leftarm', [1.07, 1, 1.07]], ['rightarm', [1.07, 1, 1.07]]] },
        cut(T) {
            beard(T, 'beard', { len: 0.045, wide: 0.75, count: 130, seed: 12, moustache: 0.8 });
            const rim = (A) => {
                const brow = 1.690 - 0.076 * (1 - smooth(4.5, 8.5, A));
                const cheek = lerp(brow, 1.508, smooth(41, 47, A));
                return lerp(lerp(cheek, 1.555, smooth(74, 100, A)), 1.528, smooth(112, 150, A));
            };
            const fn = helmFn({ rx: 0.116, front: 0.139, back: 0.126, waist: 1.696, high: 0.108, rim, flare: (A, y) => 0.16 * smooth(100, 150, A) * smooth(1.6, 1.53, y) + 0.02 * smooth(1.62, 1.5, y) });
            const helm = T.set();
            helm.add(surface(fn, 20, 160, { closed: true, uRep: 3, vRep: 1.2 }), 'iron');
            helm.edge(fn, 1, 0.0056, 'trim', 200);
            const brow = [];
            for (let i = 0; i <= 24; i++) { const a = lerp(-82, 82, i / 24) * D2R; const q = fn(0.47, a / TAU + 0.5, new THREE.Vector3()); q.y += 0.006 * Math.cos(a * 2); brow.push(q); }
            helm.bar(brow, 0.0075, 'trim', 8);
            // The crest runs from the brow over the crown and down to the nape
            const line = (k, out) => (k < 0.42 ? fn(lerp(0.36, 0, k / 0.42), 0.5, out) : fn(lerp(0, 0.66, (k - 0.42) / 0.58), 1, out));
            combCrest(helm, line, 'plume', 'trim', { high: 0.135, count: 240 });
            T.on('head', helm);
            // The hem of his mail sleeves, and rings on the bare arm below it
            const hem = T.set();
            const band = sleeveFn(UPPER_ARM, 0.286, 0.314);
            hem.add(surface(band, 2, 28, { closed: true, uRep: 3, vRep: 0.4 }), 'leather');
            hem.edge(band, 0, 0.0055, 'trim', 28);
            hem.edge(band, 1, 0.0055, 'trim', 28);
            T.both('arm', hem);
            armRings(T, [0.372, 0.394], 'trim', 0.0085);
        },
        mats: () => ({ leather: leather(0x4a3222), iron: iron(0x8098ba, 0.4), trim: gilt(0xd9b25e, 0.28), ...hair('beard', 0x5a4234), ...hair('plume', 0x2f86cc, { roughness: 0.6, sheen: 0.8 }) }),
        harness: { plate: 0x7890b4, under: 0x44566e, trim: 0xd0a850, stone: 0x2a88c8, stoneGlow: 0x1058a0, strap: 0x3a2a1e, mail: 0x8a98b0, glove: 0x241a14, bareArms: true },
        weapon: (kit) => buildGlaive(kit, { grip: GRIP, size: 1.12 }),
        cape: { pad: 0.06, span: 61, length: 1.1, flare: 1.8, cover: 0.06, cloth: { hex: 0x1c5a94, trim: 0xd9b25e, lining: 0x0e2c4c, seed: 3 }, rope: 'trim' },
    },

    // --- THE ENFORCER: no chapter's lord but the Horde's headsman, who keeps the captives in line -------------------------
    enforcer: {
        hide: /hair|moustache|earring/,
        build: { head: 0.95, shapes: [['spine', [0.96, 1, 0.95]], ['spine2', [1.12, 1, 1.08]], ['leftarm', [1.09, 1, 1.09]], ['rightarm', [1.09, 1, 1.09]]] },
        cut(T) {
            const p = new THREE.Vector3(), out = new THREE.Vector3(), dir = new THREE.Vector3();
            // An iron jaw, barred over the mouth and strapped behind the head
            const head = T.set();
            const jawAt = (a, t, o, off = 0) => {
                const A = Math.abs(a) / D2R;
                const y = lerp(1.590 + 0.036 * smooth(24, 62, A), 1.497 + 0.056 * smooth(34, 92, A), t);
                const r = skull(a, 0.089, 0.119, 0.1) + 0.007 * Math.sin(Math.PI * t) - 0.03 * t ** 3 + 0.006 * bump(A, 0, 10) + off;
                return o.set(Math.sin(a) * r, y, HEAD_Z + 0.004 + Math.cos(a) * r);
            };
            const jaw = (t, u, o) => jawAt(lerp(-96, 96, u) * D2R, t, o);
            head.add(surface(jaw, 8, 44, { uRep: 2, vRep: 0.6 }), 'iron');
            for (const t of [0, 1]) head.edge(jaw, t, 0.0064, 'trim', 56);
            head.add(surface((t, u, o) => jawAt(lerp(-31, 31, u) * D2R, lerp(0.25, 0.62, t), o, 0.0014), 3, 16), 'dark');
            for (const t of [0.23, 0.64]) head.bar(Array.from({ length: 13 }, (_, i) => jawAt(lerp(-33, 33, i / 12) * D2R, t, new THREE.Vector3(), 0.003)), 0.0062, 'trim', 7);
            for (let i = -3; i <= 3; i++) head.bar([0.22, 0.36, 0.5, 0.65].map((t) => jawAt(i * 8.6 * D2R, t, new THREE.Vector3(), 0.0048)), 0.0046, 'steel', 7);
            for (const s of [-1, 1]) for (const [A, t] of [[46, 0.24], [46, 0.74], [66, 0.24], [66, 0.74], [86, 0.5]]) head.prim(new THREE.SphereGeometry(0.0078, 9, 7), 'trim', jawAt(s * A * D2R, t, new THREE.Vector3(), 0.001));
            // Degrees from the front, how high, how far from the head's axis: one strap goes over the ear, one under it
            const OVER = [[72, 1.616, 0.089], [80, 1.655, 0.0925], [90, 1.692, 0.0935], [110, 1.694, 0.0995], [120, 1.69, 0.103], [135, 1.682, 0.109], [150, 1.674, 0.115], [180, 1.666, 0.119]];
            const UNDER = [[72, 1.576, 0.091], [90, 1.574, 0.0885], [102, 1.574, 0.0885], [110, 1.583, 0.0935], [120, 1.606, 0.1025], [135, 1.636, 0.11], [150, 1.641, 0.1165], [180, 1.64, 0.1205]];
            const row = [];
            for (const way of [OVER, UNDER]) {
                const band = (t, u, o) => {
                    const A = lerp(72, 288, u), [y, r] = lookup(way, 180 - Math.abs(A - 180), row);
                    return o.set(Math.sin(A * D2R) * r, y + lerp(0.0115, -0.0115, t), HEAD_Z + Math.cos(A * D2R) * r);
                };
                head.add(surface(band, 2, 60, { uRep: 4, vRep: 0.3 }), 'leather');
            }
            head.prim(new THREE.TorusGeometry(0.0165, 0.0046, 8, 20), 'trim', V(0, 1.6535, HEAD_Z - 0.122), [0, 0, 0], [1, 1.15, 1]);
            // Shaved, but for one lock bound up on the crown
            const knot = V(0, 1.731, HEAD_Z - 0.077), lean = V(0, 0.6, -0.8);
            const bound = knot.clone().addScaledVector(lean, 0.012);
            head.prim(new THREE.CylinderGeometry(0.0165, 0.025, 0.044, 16), 'trim', bound, [-0.927, 0, 0]);
            head.prim(new THREE.TorusGeometry(0.0232, 0.0046, 8, 20), 'trim', knot.clone().addScaledVector(lean, 0.002), [Math.PI / 2 - 0.927, 0, 0]);
            addColoured(head, cards(96, (i, rnd) => {
                const b = rnd() * TAU, k = Math.sqrt(rnd());
                p.copy(knot).addScaledVector(lean, 0.03);
                p.x += Math.cos(b) * 0.0135 * k;
                p.y += Math.sin(b) * 0.0108 * k;
                p.z += Math.sin(b) * 0.0081 * k;
                out.set(Math.cos(b), Math.sin(b) * 0.8, Math.sin(b) * 0.6);
                dir.copy(lean).addScaledVector(out, 0.22 * k);
                return { at: p, out: out.clone(), dir: dir.clone(), len: 0.3 + rnd() * 0.15, wide: 0.02 + rnd() * 0.012, hang: 4.4, curl: 0.1, tone: 0.55 + rnd() * 0.6 };
            }, { seed: 51, segs: 9, root: 0.6 }), 'knotLock');
            T.on('head', head);
            // One shoulder of iron on its strap; over the other the chain he leads them by
            pauldron(T, { only: 'right', lames: 3, size: 1.15, seam: 'trim' });
            strap(T, V(-0.02, 1.29, -0.045), V(-0.158, 0.21, 0), V(0, 0, 0.2), { width: 0.046, studs: 24, stud: 'trim' });
            chainRound(T, V(0.02, 1.29, -0.045), V(0.158, 0.21, 0), V(0, 0, 0.2), 'steel');
            armRings(T, [0.345, 0.367], 'iron', 0.0085);
            const guard = T.set();
            const sleeve = sleeveFn(FOREARM, 0.512, 0.69);
            guard.add(surface(sleeve, 5, 28, { closed: true, uRep: 2, vRep: 0.6 }), 'iron');
            for (const t of [0, 0.5, 1]) guard.edge(sleeve, t, 0.0062, 'trim', 28);
            T.on('rightforearm', guard, { mirror: true });
            // ...and the end of it wound round his left arm, down to an open shackle
            const wound = T.set();
            const R = 0.0145, THICK = 0.0046, TURNS = 3.1;
            const coil = new THREE.CatmullRomCurve3(Array.from({ length: 61 }, (_, i) => {
                const k = i / 60, a = k * TURNS * TAU, x = lerp(0.528, 0.652, k), [cy, cz, ry, rz] = lookup(BARE_FOREARM, x, []);
                return V(x, cy + (ry + 0.0095) * Math.cos(a), cz + (rz + 0.0095) * Math.sin(a));
            }));
            const at = coil.getSpacedPoints(Math.round(coil.getLength() / linkStep(R, THICK)));
            links(wound, at, at.map((q) => { const [cy, cz] = lookup(BARE_FOREARM, q.x, []); return V(0, q.y - cy, q.z - cz).normalize(); }), 'steel', { r: R, thick: THICK });
            const cuff = (t, u, o) => { const x = lerp(0.664, 0.69, t), a = u * TAU, [cy, cz, ry, rz] = lookup(BARE_FOREARM, x, []); return o.set(x, cy + (ry + 0.012) * Math.cos(a), cz + (rz + 0.012) * Math.sin(a)); };
            wound.add(surface(cuff, 2, 28, { closed: true, uRep: 2, vRep: 0.2 }), 'iron');
            for (const t of [0, 1]) wound.edge(cuff, t, 0.0045, 'iron', 28);
            T.on('leftforearm', wound);
            belt(T, {
                high: 0.054, pad: 0.038, studs: 24, stud: 'trim', trim: 'trim',
                buckle(set, z) {
                    set.prim(new THREE.TorusGeometry(0.055, 0.0115, 10, 28), 'trim', V(0, 1.045, z + 0.014), [0, 0, 0], [1.12, 1, 0.8]);
                    set.prim(new THREE.BoxGeometry(0.018, 0.118, 0.014), 'steel', V(0, 1.045, z + 0.018));
                    // Shackles on either hip, open, for the next pair of hands
                    for (const [a, turn] of [[1.02, 0.35], [-1.12, -0.3], [-1.55, 0.2]]) {
                        const hook = trunkRing(1.0, a, 0.062, new THREE.Vector3());
                        const face = V(Math.sin(a), 0, Math.cos(a));
                        links(set, [0, 1, 2].map((i) => V(hook.x, hook.y - i * linkStep(0.012, 0.004), hook.z)), [face, face, face], 'steel', { r: 0.012, thick: 0.004 });
                        for (const [dy, roll, gap] of [[0.118, turn, 0.82], [0.128, turn - 0.9, 0.8]]) set.prim(new THREE.TorusGeometry(0.041, 0.0088, 8, 22, TAU * gap), 'iron', V(hook.x, hook.y - dy, hook.z + (roll === turn ? 0 : 0.012)), [0, a + (roll === turn ? 0 : 0.5), roll + 2.1]);
                    }
                },
            });
            hanging(T, { len: 0.56, width: 0.22, mat: 'apron', trim: 'trim' });
            skirt(T, { len: 0.29, strips: 15, width: 0.078, studs: 'trim' });
            greaves(T, { knee: false });
        },
        mats: () => ({
            ...hair('knot', 0x1c1613, { sheen: 0.45 }), iron: iron(0x5a5552, 0.44), under: iron(0x2c2927, 0.55), steel: iron(0x8a8680, 0.38), trim: gilt(0xa8713a, 0.36),
            leather: leather(0x4c2c1d), leatherDark: leather(0x22150f), apron: leather(0x4a1a14, 0.62), dark: new THREE.MeshBasicMaterial({ color: 0x050404 }),
        }),
        weapon: (kit) => buildHeadsmanAxe(kit, { grip: GRIP, size: 1.1 }),
    },

    // --- THE GRAVE KING: the strongest man of a forgotten people, buried in his bronze, with cold fire in him -----------
    barrow: {
        hide: /hair|moustache|earring/,
        build: { head: 0.95, shapes: [['spine', [0.93, 1, 0.92]], ['spine2', [1.15, 1, 1.1]], ['leftarm', [1.08, 1, 1.08]], ['rightarm', [1.08, 1, 1.08]]] },
        cut(T) {
            beard(T, 'beard', { len: 0.185, wide: 1.1, fork: 0.7, count: 220, seed: 15, moustache: 1.3 });
            // Hair that went on growing: from under the crown down over his shoulders
            const head = T.set();
            const out = new THREE.Vector3(), dir = new THREE.Vector3(), p = new THREE.Vector3();
            const scalp = (t, u, o) => {
                const a = lerp(62, 298, u) * D2R;
                const y = lerp(1.715, 1.545, t);
                const r = skull(a, 0.094, 0.112, 0.108) + 0.010 + 0.012 * Math.sin(Math.PI * t);
                return o.set(Math.sin(a) * r, y, HEAD_Z + Math.cos(a) * r);
            };
            addColoured(head, shadeRows(surface(scalp, 6, 40, { uRep: 5, vRep: 1 }), 6, 40, () => 0.5), 'beard');
            addColoured(head, cards(230, (i, rnd) => {
                const u = rnd(), t = rnd() * 0.85;
                scalp(t, u, p);
                const a = lerp(62, 298, u) * D2R;
                out.set(Math.sin(a), 0, Math.cos(a));
                dir.set(Math.sin(a) * 0.3 + (rnd() - 0.5) * 0.2, -1, Math.cos(a) * 0.3);
                return { at: p, out, dir, len: (0.2 + rnd() * 0.12) * (1 - t * 0.35), wide: 0.034 + rnd() * 0.014, hang: 0.3, curl: 0.16 };
            }, { seed: 37, segs: 6, root: 0.5 }), 'beardLock');
            // The crown: a band of grave gold, nine tall points gone green, cold stones between them
            const ringAt = (a, y, o, wide = 0) => { const r = skull(a, 0.102, 0.124, 0.112) + wide; return o.set(Math.sin(a) * r, y - 0.012 * Math.cos(a), HEAD_Z + Math.cos(a) * r); };
            const band = (t, u, o) => ringAt((u - 0.5) * TAU, lerp(1.738, 1.69, t), o, 0.006);
            head.add(surface(band, 2, 56, { closed: true, uRep: 5, vRep: 0.4 }), 'crown');
            head.edge(band, 0, 0.0055, 'trim', 56);
            head.edge(band, 1, 0.0062, 'trim', 56);
            for (let i = 0; i < 9; i++) {
                const a = (i / 9) * TAU;
                const h = [0.15, 0.085, 0.12, 0.08, 0.11, 0.11, 0.045, 0.12, 0.085][i];
                const point = (t, u, o) => {
                    const half = 0.034 * (1 - t) ** 0.8 * (1 + 0.5 * bump(t, 0.35, 0.16));
                    return ringAt(a + ((u - 0.5) * 2 * half) / 0.115, 1.732 + h * t, o, 0.006 + 0.026 * t * t + 0.008 * (1 - Math.abs(2 * u - 1)) * (1 - t));
                };
                head.add(surface(point, 8, 4), 'crown');
                head.prim(new THREE.SphereGeometry(i ? 0.0085 : 0.014, 12, 10), 'soul', ringAt(a, 1.714, new THREE.Vector3(), 0.012), [0, a, 0], [1, 1.35, 0.6]);
                if (i) head.prim(new THREE.TorusGeometry(0.0105, 0.0028, 6, 16), 'trim', ringAt(a, 1.714, new THREE.Vector3(), 0.0115), [0, a, 0], [1, 1.3, 1]);
                else head.prim(new THREE.TorusGeometry(0.0165, 0.0042, 8, 22), 'trim', ringAt(a, 1.714, new THREE.Vector3(), 0.0125), [0, a, 0], [1, 1.35, 1]);
            }
            T.on('head', head);
            T.overlay((u, v) => (u > 0.6 && v > 0.1 && v < 0.5) || (u > 0.33 && u < 0.56 && v > 0.6 && v < 0.79), 0.0012, 'ember');
            collar(T, { low: 1.345, rows: [['trim', 0, 0.3], ['iron', 0.32, 0.6], ['trim', 0.62, 0.74], ['iron', 0.76, 0.92], ['trim', 0.93, 1]] });
            const jewel = T.set();
            jewel.prim(new THREE.CylinderGeometry(0.044, 0.05, 0.016, 8), 'crown', V(0, 1.325, 0.134), [Math.PI / 2 - 0.06, 0, 0]);
            jewel.prim(new THREE.SphereGeometry(0.026, 16, 12), 'soul', V(0, 1.325, 0.143), [0, 0, 0], [1, 1.2, 0.5]);
            T.on('spine2', jewel);
            pauldron(T, { lames: 3, size: 1.16, seam: 'trim', spikes: 1, spike: 'bone' });
            armRings(T, [0.37, 0.392], 'trim', 0.0085);
            bracers(T, { ribs: 2, rib: 'trim' });
            belt(T, {
                high: 0.052, pad: 0.038, studs: 22, stud: 'trim', trim: 'trim',
                buckle(set, z) {
                    set.prim(new THREE.CylinderGeometry(0.066, 0.072, 0.02, 10), 'crown', V(0, 1.045, z + 0.012), [Math.PI / 2, 0, 0]);
                    set.prim(new THREE.TorusGeometry(0.047, 0.007, 10, 28), 'trim', V(0, 1.045, z + 0.024));
                    set.prim(new THREE.SphereGeometry(0.03, 18, 12), 'soul', V(0, 1.045, z + 0.022), [0, 0, 0], [1, 1, 0.5]);
                },
            });
            skirt(T, { len: 0.35, strips: 13, width: 0.1, mat: 'iron', below: 'mail', trim: 'trim', studs: 'trim', pad: 0.034 });
            hanging(T, { len: 0.6, width: 0.2, mat: 'cloth', trim: 'trim', pad: 0.074 });
            greaves(T, {});
        },
        mats: (kit) => ({
            ...hair('beard', 0xa3ab9f, { roughness: 0.7, sheen: 0.5 }),
            iron: iron(0x4c6a5e, 0.46), under: iron(0x263630, 0.55), trim: gilt(0xb79a52, 0.4), crown: gilt(0x8fae84, 0.42, 0.04), mail: mail(0x5f7068),
            leather: leather(0x33362c), leatherDark: leather(0x1e211b), cloth: cloth(0x173a35), bone: kit.pbr(0x8f876c, 0.7, 0.02), soul: kit.glow(0x38ffb4, 1.9),
            ember: new THREE.MeshBasicMaterial({ map: emberSkin(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }),
        }),
        weapon: (kit) => buildBarrowBlade(kit, { grip: GRIP, size: 1.1 }),
        cape: { pad: 0.06, span: 62, length: 1.2, flare: 1.85, cover: 0.04, cloth: { hex: 0x22332f, trim: 0x8a7a48, lining: 0x0c2b26, rag: 0.95, seed: 21 }, rope: 'trim' },
        extras: (hang, mats) => soulFires(hang, mats),
        tick(f, m) {
            const heat = f.state === 'DEAD' ? 0.06 : (f.enraged ? 1.7 : 0.85) * (0.8 + 0.2 * Math.sin(fireClock.value * 2.3));
            m.ember.color.setRGB(0.12 * heat, 1.15 * heat, 1.5 * heat);
            m.soul.color.set(0x38ffb4).multiplyScalar(0.2 + heat * 1.6);
        },
    },
};


/** Gorrun's fires: a flame on every candle, and two lamps swinging from the yoke. */
function lampFires(hang, m) {
    const palette = firePalette(0xff9a28, 0xfff2c0);
    const ticks = [];
    const crown = new THREE.Group();
    for (let i = 0; i < CANDLES; i++) {
        const a = (i / CANDLES) * TAU;
        const r = skull(a, 0.098, 0.121, 0.108) + 0.012;
        const f = makeFlame({ palette, width: 0.055, height: 0.09, intensity: 1.7, speed: 1.3 });
        f.position.set(Math.sin(a) * r, 1.706 + 0.016 - 0.012 * Math.cos(a) + candleHeight(i) - 0.004, HEAD_Z + Math.cos(a) * r);
        crown.add(f);
    }
    hang('head', crown);
    const cage = new THREE.Group();
    const add = (geo, mat, y, x = 0, z = 0) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = mat !== m.glow; cage.add(o); return o; };
    add(new THREE.CylinderGeometry(0.003, 0.003, 0.07, 6), m.iron, -0.035);
    add(new THREE.ConeGeometry(0.062, 0.052, 6), m.iron, -0.092);
    add(new THREE.CylinderGeometry(0.056, 0.056, 0.012, 6), m.trim, -0.122);
    add(new THREE.CylinderGeometry(0.056, 0.048, 0.02, 6), m.iron, -0.232);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; add(new THREE.CylinderGeometry(0.0042, 0.0042, 0.1, 6), m.iron, -0.175, Math.sin(a) * 0.05, Math.cos(a) * 0.05); }
    add(new THREE.SphereGeometry(0.026, 12, 10), m.glow, -0.186).scale.set(1, 1.5, 1);
    for (const s of [-1, 1]) {
        const hook = new THREE.Object3D();
        hook.position.set(HOOK[0] * s, HOOK[1] - 0.03, HOOK[2]);
        const lamp = new THREE.Group();
        lamp.add(cage.clone());
        const f = makeFlame({ palette, width: 0.11, height: 0.17, intensity: 1.8, speed: 1.4 });
        f.position.y = -0.222;
        lamp.add(f);
        hook.add(lamp);
        hang('spine2', hook);
        ticks.push(pendulum(lamp));
    }
    return (dt) => { for (const t of ticks) t(dt); };
}

/** The Grave King's fires: cold flames standing in the crown, and a light in each eye. */
/** Fire standing in the ravager's crown. */
function crownFires(hang) {
    const palette = firePalette(0xff4a10, 0xffe09a);
    const head = new THREE.Group();
    for (const [a, size] of [[0, 1], [2.1, 0.8], [-2.1, 0.8]]) {
        const f = makeFlame({ palette, width: 0.125 * size, height: 0.25 * size, intensity: 1.5, speed: 1.4 });
        f.position.set(Math.sin(a) * 0.04, 1.69, -0.0125 + Math.cos(a) * 0.05);
        head.add(f);
    }
    hang('head', head);
    return null;
}

function soulFires(hang, m) {
    const palette = firePalette(0x38ffb4, 0xe0fff2);
    const head = new THREE.Group();
    for (const [a, size] of [[0, 1], [2.1, 0.85], [-2.1, 0.85]]) {
        const f = makeFlame({ palette, width: 0.13 * size, height: 0.24 * size, intensity: 1.3, speed: 1.1 });
        f.position.set(Math.sin(a) * 0.05, 1.735, HEAD_Z + Math.cos(a) * 0.05);
        head.add(f);
    }
    for (const s of [-1, 1]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0072, 10, 8), m.soul);
        eye.position.set(s * EYE[0], EYE[1], EYE[2]);
        eye.scale.set(1.35, 0.8, 0.6);
        head.add(eye);
    }
    hang('head', head);
    return null;
}

// =============================================================================
// Dressing
// =============================================================================

const wardrobe = new Map();      // preset -> the parts of that man's outfit, and his cut of the body

/**
 * Stiff plates on a generated body have joints of their own beside the limb they guard (tools/meshy-bake/finish.mjs
 * puts them there). Each follows where that limb points by its own share, the plates farther out more than the
 * first, and none of them how the limb is twisted: plates do not wring.
 */
function turnPlates(modelRoot) {
    const plain = (name) => MixamoAnimRetargeter.normalizeBoneName(name);
    modelRoot.traverse((joint) => {
        const { follows, share } = joint.userData;
        const limb = joint.isBone && follows && joint.parent.children.find((b) => b.isBone && plain(b.name) === plain(follows));
        if (!limb) return;
        const along = limb.children.find((b) => b.isBone).position.clone().normalize();
        const rest = along.clone().applyQuaternion(limb.quaternion), now = new THREE.Vector3(), swing = new THREE.Quaternion();
        joint.updateMatrix = function updateMatrix() {
            swing.setFromUnitVectors(rest, now.copy(along).applyQuaternion(limb.quaternion));
            this.quaternion.identity().slerp(swing, share);
            THREE.Object3D.prototype.updateMatrix.call(this);
        };
    });
}

/** 'warlord_reaver_1' -> { who: 'reaver', twin: 1 } */
function read(preset) {
    const [, who, twin] = preset.split('_');
    return { who, twin: Number(twin) || 0 };
}

/**
 * Turn the bare body into one of the warlords.
 * @param {THREE.Object3D} modelRoot a fresh copy of Warlord.glb, its materials already his own
 * @param {string} preset 'warlord_<who>' with '_1' for the second Reaver
 * @param {object} helpers pbr, tube, glow, shadow and reshape from characterForge.js
 * @param {{ size: number }} opts size: the fighter's scale over the gear's own (see gearScale in fighter.js)
 * @returns {object} what attachCharacterGear hands back: swordRig, extraMaterials, gearTick, drape
 */
export function dressWarlord(modelRoot, preset, helpers, { size = 1.25 } = {}) {
    const { who, twin } = read(preset);
    const design = DESIGNS[who];
    const kit = forgeKit(helpers);
    modelRoot.traverse((o) => {
        const n = `${o.name} ${o.material && o.material.name}`.toLowerCase();
        if (o.isMesh && design.hide && design.hide.test(n)) o.visible = false;
        if (o.isMesh && design.tint) for (const [part, hex] of Object.entries(design.tint)) if (n.includes(part)) o.material.color.set(hex);
    });
    const fit = new Fitting(modelRoot);
    const { skel, S, index, body } = fit;
    const bone = (name) => skel.bones[index.get(name)];
    const limbs = [bone('leftarm'), bone('rightarm'), ...skel.bones.filter((b) => b.userData.follows)];

    // His build: a longer neck and a smaller head than the sculpt's, and muscle where he needs it.
    if (design.ownBody) {
        turnPlates(modelRoot);
        if (design.build) helpers.reshape(modelRoot, design.build.shapes.map(([name, k]) => [bone(name), k]), limbs);
    } else {
        const { head = 0.94, neck = 1.16, lift = 1.3, shapes = [] } = design.build || {};
        helpers.reshape(modelRoot, [...shapes, ['neck', [0.94, 1, 0.94]], ['head', [1 / 0.94, 1, 1 / 0.94]]].map(([name, k]) => [bone(name), k]), limbs);
        bone('neck').position.multiplyScalar(neck);
        bone('head').position.multiplyScalar(lift);
        bone('head').scale.multiplyScalar(head);
    }

    let outfit = wardrobe.get(preset);
    if (!outfit) {
        const T = new Tailor(fit, kit);
        design.cut(T, { twin });
        const cape = design.cape && capeLine(design.cape);
        if (cape && design.cape.fur) furRoll(T, cape, design.cape.fur);
        if (cape && design.cape.rope) {
            const set = T.set();
            set.bar(cape, 0.0125, design.cape.rope, 10);
            for (const p of [cape[0], cape[cape.length - 1]]) set.prim(new THREE.SphereGeometry(0.03, 16, 12), design.cape.rope, p.clone(), [0, 0, 0], [1, 1, 0.6]);
            T.on('spine2', set);
        }
        outfit = { parts: T.parts, cape, body: null };
        wardrobe.set(preset, outfit);
    }
    // The harness cuts away the skin it covers, so a man in plate needs a body of his own to cut.
    if (design.harness) {
        if (!outfit.body) { outfit.body = body.geometry.clone(); outfit.body.userData = {}; }
        body.geometry = outfit.body;
    }

    const mats = design.mats(kit);
    const holders = new Map();
    const holder = (name, side) => {
        const key = `${name}/${side || ''}`;
        if (holders.has(key)) return holders.get(key);
        const g = new THREE.Group();
        const m = new THREE.Matrix4().copy(skel.boneInverses[index.get(name)]).scale(V(S, S, S));
        let parent = bone(name);
        if (side) { const { pivot, pre } = shoulderPivot(skel, index, side); m.premultiply(pre); parent = pivot; }
        m.decompose(g.position, g.quaternion, g.scale);
        parent.add(g);
        holders.set(key, g);
        return g;
    };
    for (const part of outfit.parts) {
        const mat = mats[part.mat];
        if (!mat) throw new Error(`${preset}: no material '${part.mat}'`);
        let mesh;
        if (part.skinned) {
            mesh = new THREE.SkinnedMesh(part.geo, mat);
            body.parent.add(mesh);
            mesh.bind(skel, body.bindMatrix);
        } else {
            mesh = new THREE.Mesh(part.geo, mat);
            holder(part.bone, part.side).add(mesh);
        }
        mesh.frustumCulled = false;
        const solid = !mat.transparent;
        mesh.castShadow = solid;
        mesh.receiveShadow = solid;
        if (!solid) mesh.renderOrder = 2;
    }
    const extraMaterials = Object.values(mats).filter((m) => m.emissive);
    if (design.harness) extraMaterials.push(...(forgeKnightHarness(modelRoot, { pbr: kit.pbr, tube: kit.tube }, design.harness) || []));

    mats.body = body.material;

    let drape = null;
    if (outfit.cape) {
        const { length, flare, cover = 0, cloth: look } = design.cape;
        const bones = new Map([...index].map(([name, i]) => [name, skel.bones[i]]));
        drape = new Drape({ yoke: holder('spine2'), bones, top: outfit.cape, length, flare, pad: cover, ...cloakCloth(look) });
        mats.cape = drape.mesh.children.map((o) => o.material);
        extraMaterials.push(...mats.cape);
    }
    const more = design.extras ? design.extras((name, node) => holder(name).add(node), mats) : null;
    const gearTick = design.tick || more ? (dt, f) => { if (design.tick) design.tick(f, mats); if (more) more(dt); } : null;
    return { swordRig: design.weapon(kit, { twin, size }), extraMaterials, gearTick, drape };
}

/** The upper edge of a cloak across his back, from his left shoulder to his right. */
function capeLine({ y = 1.445, span = 60, pad = 0.04, cols = 11, line: given = null }) {
    if (given) return new THREE.CatmullRomCurve3(given.map((p) => V(...p))).getPoints(cols - 1);
    const line = [];
    for (let i = 0; i < cols; i++) {
        const k = (i / (cols - 1)) * 2 - 1;
        const p = trunkRing(y + 0.018 * (1 - k * k), Math.PI + k * span * D2R, pad, new THREE.Vector3());
        line.push(p);
    }
    return line;
}
