import * as THREE from 'three';
import { MixamoAnimRetargeter } from './animRetarget.js';

/**
 * Kael's knight harness: full plate over mail, fitted to the Brute model.
 *
 * Two kinds of armour, because they have to move differently:
 * - Mail and gloves are cut from the body mesh itself, pushed out along its normals and
 *   skinned to the same skeleton, so they bend exactly as the body does. The skin they
 *   cover is removed from the body mesh.
 * - Plates are rigid and ride one bone each: cuirass, plackart, fauld, gorget, arm and leg
 *   harness. Where the body bends, one plate slides under the next and mail shows in the gap.
 *
 * Every plate is authored in the model's bind pose, in gear units (1 = hip height, +X the
 * hero's left, +Y up, +Z out of the chest), and placed with the bone's inverse bind matrix.
 * That needs no rest pose at call time and is unaffected by the proportion tweaks on the bones.
 * The left side is authored; the right is its mirror.
 */

const D2R = Math.PI / 180;
const TAU = Math.PI * 2;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (e0, e1, x) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const spow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Linear lookup in rows sorted by their first column (either direction); returns the other columns. */
export function lookup(rows, key, out = []) {
    const asc = rows[0][0] < rows[rows.length - 1][0];
    let lo = rows[0], hi = rows[rows.length - 1];
    if (asc ? key <= lo[0] : key >= lo[0]) hi = lo;
    else if (asc ? key >= hi[0] : key <= hi[0]) lo = hi;
    else {
        for (let i = 0; i < rows.length - 1; i++) {
            const a = rows[i], b = rows[i + 1];
            if (asc ? (key >= a[0] && key <= b[0]) : (key <= a[0] && key >= b[0])) { lo = a; hi = b; break; }
        }
    }
    const t = lo === hi ? 0 : (key - lo[0]) / (hi[0] - lo[0]);
    for (let c = 1; c < lo.length; c++) out[c - 1] = lerp(lo[c], hi[c], t);
    return out;
}

// -----------------------------------------------------------------------------
// The body the plates are fitted to (measured from Brute.glb in bind pose)
// -----------------------------------------------------------------------------

// Trunk per height: half-width, front depth, back depth.
const TORSO = [
    [0.92, 0.200, 0.143, -0.181],
    [0.96, 0.192, 0.151, -0.175],
    [1.00, 0.194, 0.148, -0.165],
    [1.05, 0.183, 0.141, -0.138],
    [1.08, 0.178, 0.139, -0.141],
    [1.11, 0.180, 0.136, -0.148],
    [1.14, 0.191, 0.135, -0.160],
    [1.17, 0.205, 0.129, -0.176],
    [1.20, 0.213, 0.126, -0.189],
    [1.23, 0.221, 0.123, -0.198],
    [1.26, 0.231, 0.121, -0.209],
    [1.29, 0.246, 0.125, -0.212],
    [1.32, 0.256, 0.125, -0.219],
    [1.35, 0.258, 0.120, -0.221],
    [1.38, 0.250, 0.108, -0.219],
    [1.41, 0.245, 0.092, -0.212],
    [1.44, 0.235, 0.072, -0.207],
    [1.47, 0.230, 0.053, -0.195],
    [1.50, 0.215, 0.050, -0.175],
];
export const SHOULDER = V(0.220, 1.427, -0.084);
const ELBOW = V(0.469, 1.428, -0.088);
// Limbs: position along the limb, then section centre and radii.
export const UPPER_ARM = [[0.29, 1.420, -0.093, 0.100, 0.113], [0.36, 1.417, -0.090, 0.092, 0.106], [0.445, 1.419, -0.083, 0.083, 0.097]];
export const FOREARM = [[0.505, 1.416, -0.092, 0.078, 0.090], [0.57, 1.4175, -0.0885, 0.0755, 0.0855], [0.63, 1.424, -0.089, 0.067, 0.078], [0.688, 1.4275, -0.091, 0.054, 0.068]];
const CUFF = [[0.655, 1.4265, -0.090, 0.079, 0.091], [0.70, 1.4275, -0.091, 0.061, 0.073], [0.732, 1.4275, -0.091, 0.051, 0.068]];
export const SHIN = [[0.47, 0.115, -0.015, 0.104, 0.114], [0.36, 0.101, -0.022, 0.091, 0.108], [0.27, 0.097, -0.021, 0.078, 0.092], [0.15, 0.094, -0.012, 0.069, 0.090]];
// Foot by distance forward: half-width and height of the boot's upper.
const FOOT = [[0.05, 0.081, 0.178], [0.08, 0.081, 0.158], [0.10, 0.082, 0.137], [0.155, 0.081, 0.106], [0.20, 0.076, 0.089], [0.246, 0.063, 0.072], [0.265, 0.042, 0.050], [0.278, 0.005, 0.018]];

const MAIL_PAD = 0.0045;        // how far the mail stands off the skin
const GLOVE_PAD = 0.003;
const MAIL_TILE = 0.084;        // one texture tile (six rings) in gear units
const WRIST_X = 0.70;
const BARE_FROM_X = 0.30;       // where the sleeves of the mail end on a man who goes bare-armed
const MAIL_TOP_Y = 1.555;       // mail collar stops under the jaw

const _row = [];

/** A point on a ring around the trunk at height y; a = 0 is the sternum, pad is the stand-off. */
export function trunkRing(y, a, pad, out) {
    const [x, zf, zb] = lookup(TORSO, y, _row);
    const cz = (zf + zb) / 2;
    const rz = (zf - zb) / 2;
    return out.set((x + pad) * spow(Math.sin(a), 0.82), y, cz + (rz + pad) * spow(Math.cos(a), 0.82));
}

// -----------------------------------------------------------------------------
// Textures
// -----------------------------------------------------------------------------

let texCache = null;

export function harnessTextures() {
    if (texCache) return texCache;
    const make = (w, h, draw, srgb) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        draw(c.getContext('2d'), w, h);
        const t = new THREE.CanvasTexture(c);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        return t;
    };
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

    // Polished plate: an even surface with fine brushing and a few scuffs.
    const plate = (bump) => (ctx, w, h) => {
        seed = 7;
        ctx.fillStyle = bump ? '#808080' : '#ccd2da';
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 520; i++) {
            const y = rnd() * h, x = rnd() * w, len = 18 + rnd() * 110;
            const light = rnd() > 0.5;
            const a = 0.02 + rnd() * (bump ? 0.07 : 0.035);
            ctx.strokeStyle = light ? `rgba(255,255,255,${a})` : `rgba(${bump ? '0,0,0' : '40,48,62'},${a})`;
            ctx.lineWidth = 1;
            for (const dx of [0, -w]) {
                ctx.beginPath();
                ctx.moveTo(x + dx, y);
                ctx.lineTo(x + dx + len, y + (rnd() - 0.5) * 1.5);
                ctx.stroke();
            }
        }
        for (let i = 0; i < 14; i++) {
            ctx.fillStyle = bump ? 'rgba(0,0,0,0.08)' : 'rgba(46,54,68,0.06)';
            ctx.beginPath();
            ctx.ellipse(rnd() * w, rnd() * h, 2 + rnd() * 7, 1 + rnd() * 2, rnd() * 3, 0, TAU);
            ctx.fill();
        }
    };

    // Mail: rows of linked rings, each row lapping the one above; tiles seamlessly.
    const mail = (bump) => (ctx, w, h) => {
        ctx.fillStyle = bump ? '#1c1c1c' : '#12151a';
        ctx.fillRect(0, 0, w, h);
        const pitch = w / 6;
        const rowH = pitch / 2;
        const rows = Math.round(h / rowH);
        for (let r = -1; r <= rows; r++) {
            const odd = ((r % 2) + 2) % 2 === 1;
            const lean = odd ? 0.25 : -0.25;
            for (let c = -1; c <= 6; c++) {
                const cx = c * pitch + (odd ? pitch / 2 : 0) + pitch / 2;
                const cy = r * rowH + rowH / 2;
                ctx.lineWidth = pitch * 0.16;
                ctx.strokeStyle = bump ? '#f2f2f2' : odd ? '#98a1ae' : '#b6bec9';
                ctx.beginPath();
                ctx.ellipse(cx, cy, pitch * 0.5, rowH * 0.8, lean, 0, TAU);
                ctx.stroke();
                if (!bump) {
                    ctx.lineWidth = pitch * 0.07;
                    ctx.strokeStyle = 'rgba(16,20,26,0.55)';
                    ctx.beginPath();
                    ctx.ellipse(cx, cy + pitch * 0.05, pitch * 0.5, rowH * 0.8, lean, Math.PI * 0.15, Math.PI * 0.85);
                    ctx.stroke();
                }
            }
        }
    };

    texCache = {
        plateMap: make(256, 256, plate(false), true),
        plateBump: make(256, 256, plate(true), false),
        mailMap: make(192, 192, mail(false), true),
        mailBump: make(192, 192, mail(true), false),
    };
    return texCache;
}

// -----------------------------------------------------------------------------
// Geometry
// -----------------------------------------------------------------------------

/**
 * A surface from a function: fn(t, u, out) with t and u in 0..1. `closed` means u wraps.
 * The winding is turned so the convex side is the front face.
 */
export function surface(fn, nT, nU, { closed = false, uRep = 1, vRep = 1 } = {}) {
    const cols = nU + 1;
    const pos = new Float32Array((nT + 1) * cols * 3);
    const uv = new Float32Array((nT + 1) * cols * 2);
    const p = new THREE.Vector3();
    const centre = new THREE.Vector3();
    for (let i = 0; i <= nT; i++) {
        for (let j = 0; j <= nU; j++) {
            fn(i / nT, j / nU, p);
            const k = i * cols + j;
            pos[k * 3] = p.x; pos[k * 3 + 1] = p.y; pos[k * 3 + 2] = p.z;
            uv[k * 2] = (j / nU) * uRep; uv[k * 2 + 1] = (i / nT) * vRep;
            centre.add(p);
        }
    }
    centre.multiplyScalar(1 / ((nT + 1) * cols));
    const idx = [];
    for (let i = 0; i < nT; i++) {
        for (let j = 0; j < nU; j++) {
            const a = i * cols + j;
            const b = a + cols;
            idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
    }
    // Face outward: on a convex shell, faces look away from the centroid.
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), n = new THREE.Vector3();
    let facing = 0;
    for (let f = 0; f < idx.length; f += 3) {
        A.fromArray(pos, idx[f] * 3); B.fromArray(pos, idx[f + 1] * 3); C.fromArray(pos, idx[f + 2] * 3);
        n.subVectors(B, A).cross(p.subVectors(C, A));
        facing += n.dot(p.copy(A).add(B).add(C).multiplyScalar(1 / 3).sub(centre));
    }
    if (facing < 0) for (let f = 0; f < idx.length; f += 3) { const s = idx[f + 1]; idx[f + 1] = idx[f + 2]; idx[f + 2] = s; }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    if (closed) {
        // The first and last columns are the same edge: share their normals so no crease shows.
        const nrm = geo.attributes.normal;
        for (let i = 0; i <= nT; i++) {
            const a = i * cols, b = a + nU;
            n.set(nrm.getX(a) + nrm.getX(b), nrm.getY(a) + nrm.getY(b), nrm.getZ(a) + nrm.getZ(b)).normalize();
            nrm.setXYZ(a, n.x, n.y, n.z);
            nrm.setXYZ(b, n.x, n.y, n.z);
        }
    }
    return geo;
}

/** Part of a sphere: fn over polar angle th0..th1 from `pole` and azimuth ph0..ph1 starting at `ref`. */
export function capFn(centre, radius, pole, ref, th0, th1, ph0 = 0, ph1 = TAU, squash = null) {
    const P = pole.clone().normalize();
    const A = ref.clone().addScaledVector(P, -ref.dot(P)).normalize();
    const B = new THREE.Vector3().crossVectors(P, A);
    return (t, u, out) => {
        const th = lerp(th0, th1, t), ph = lerp(ph0, ph1, u);
        out.copy(P).multiplyScalar(Math.cos(th))
            .addScaledVector(A, Math.sin(th) * Math.cos(ph))
            .addScaledVector(B, Math.sin(th) * Math.sin(ph));
        if (squash) out.multiply(squash);
        return out.multiplyScalar(radius).add(centre);
    };
}

/** A closed sleeve along X from a table of sections (arms). */
export const sleeveFn = (rows, x0, x1) => (t, u, out) => {
    const x = lerp(x0, x1, t);
    const [cy, cz, ry, rz] = lookup(rows, x, _row);
    const a = u * TAU;
    return out.set(x, cy + ry * Math.cos(a), cz + rz * Math.sin(a));
};

/** A hoop around the trunk from yTop down to yBot; `arch` lifts the lower edge at the front. */
export const hoopFn = (yTop, yBot, padTop, padBot, arch = 0) => (t, u, out) => {
    const a = (u - 0.5) * TAU;
    let yb = yBot;
    if (arch && Math.cos(a) > 0) yb += arch * Math.exp(-((0.25 * Math.sin(a) / 0.07) ** 2));
    return trunkRing(lerp(yTop, yb, t), a, lerp(padTop, padBot, t), out);
};

/**
 * Collects geometry for one bone and merges it into one mesh per material.
 * `build(true)` gives the mirror image for the other side of the body.
 */
export class PlateSet {
    constructor(tube) {
        this.tube = tube;
        this.items = new Map();
    }

    add(geo, mat, matrix = null) {
        const g = geo.index ? geo.toNonIndexed() : geo.clone();
        if (!g.attributes.normal) g.computeVertexNormals();
        if (matrix) g.applyMatrix4(matrix);
        if (!this.items.has(mat)) this.items.set(mat, []);
        this.items.get(mat).push(g);
        return this;
    }

    /** A primitive placed by position, Euler rotation and scale. */
    prim(geo, mat, pos, rot = [0, 0, 0], scale = [1, 1, 1]) {
        const m = new THREE.Matrix4().compose(pos, new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])), V(scale[0], scale[1], scale[2]));
        return this.add(geo, mat, m);
    }

    /** A round bar through the given points. */
    bar(points, radius, mat, radial = 6) {
        const r = typeof radius === 'function' ? radius : () => radius;
        const mesh = this.tube(points, r, mat, Math.max(10, points.length), radial);
        return this.add(mesh.geometry, mat);
    }

    /** A rolled edge along a surface function at fixed t (or fixed u when `alongT`). */
    edge(fn, at, radius, mat, steps = 40, alongT = false, from = 0, to = 1) {
        const pts = [];
        for (let i = 0; i <= steps; i++) {
            const s = lerp(from, to, i / steps);
            pts.push(alongT ? fn(s, at, new THREE.Vector3()) : fn(at, s, new THREE.Vector3()));
        }
        return this.bar(pts, radius, mat);
    }

    build(mirror = false) {
        const group = new THREE.Group();
        for (const [mat, geos] of this.items) {
            let count = 0;
            for (const g of geos) count += g.attributes.position.count;
            const pos = new Float32Array(count * 3);
            const nrm = new Float32Array(count * 3);
            const uv = new Float32Array(count * 2);
            let o = 0;
            for (const g of geos) {
                const n = g.attributes.position.count;
                pos.set(g.attributes.position.array.subarray(0, n * 3), o * 3);
                nrm.set(g.attributes.normal.array.subarray(0, n * 3), o * 3);
                if (g.attributes.uv) uv.set(g.attributes.uv.array.subarray(0, n * 2), o * 2);
                o += n;
            }
            if (mirror) {
                for (let i = 0; i < count; i++) { pos[i * 3] = -pos[i * 3]; nrm[i * 3] = -nrm[i * 3]; }
                // A mirror turns every triangle inside out; swap two corners to turn it back.
                for (let f = 0; f < count; f += 3) {
                    for (const [arr, k] of [[pos, 3], [nrm, 3], [uv, 2]]) {
                        for (let c = 0; c < k; c++) {
                            const a = (f + 1) * k + c, b = (f + 2) * k + c;
                            const s = arr[a]; arr[a] = arr[b]; arr[b] = s;
                        }
                    }
                }
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
            geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
            const mesh = new THREE.Mesh(geo, mat);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            group.add(mesh);
        }
        return group;
    }
}

// -----------------------------------------------------------------------------
// Mail and gloves: skinned shells cut from the body mesh
// -----------------------------------------------------------------------------

/**
 * Splits the body mesh once: skin that the harness covers leaves the body's index and
 * comes back as two shell geometries (mail, gloves) standing just off the surface.
 * The geometry is shared by every copy of the model, so the result is kept on it.
 */
function cutSkinnedLayers(body, S, headBones, bareArms) {
    const geo = body.geometry;
    if (geo.userData.knightLayers) return geo.userData.knightLayers;
    if (!geo.index || !geo.attributes.normal) return null;
    const pos = geo.attributes.position, nrm = geo.attributes.normal;
    const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
    const index = geo.index.array;

    // 0 stays skin, 1 becomes mail, 2 becomes glove
    const cls = new Uint8Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i) / S;
        if (y < 0.9) continue;                                     // feet, inside the boots
        if (Math.abs(pos.getX(i)) / S >= WRIST_X) { cls[i] = 2; continue; }
        if (bareArms && Math.abs(pos.getX(i)) / S > BARE_FROM_X) continue;
        let head = 0;
        for (let k = 0; k < 4; k++) if (headBones.has(si.getComponent(i, k))) head += sw.getComponent(i, k);
        if (head < 0.5 && y < MAIL_TOP_Y) cls[i] = 1;
    }
    const keep = [], mail = [], glove = [];
    for (let f = 0; f < index.length; f += 3) {
        const a = index[f], b = index[f + 1], c = index[f + 2];
        if (!cls[a] || !cls[b] || !cls[c]) keep.push(a, b, c);
        else if (cls[a] === 2 || cls[b] === 2 || cls[c] === 2) glove.push(a, b, c);
        else mail.push(a, b, c);
    }

    const shell = (tris, pad, withUv) => {
        const n = tris.length;
        const P = new Float32Array(n * 3), N = new Float32Array(n * 3);
        const SI = new Uint16Array(n * 4), SW = new Float32Array(n * 4);
        const UV = withUv ? new Float32Array(n * 2) : null;
        const ang = [0, 0, 0];
        for (let f = 0; f < n; f += 3) {
            // Mail UVs wrap each part like a sleeve so the rings keep one size everywhere.
            let arm = false;
            if (withUv) {
                const cx = (pos.getX(tris[f]) + pos.getX(tris[f + 1]) + pos.getX(tris[f + 2])) / (3 * S);
                arm = Math.abs(cx) > 0.235;
                for (let k = 0; k < 3; k++) {
                    const v = tris[f + k];
                    const x = pos.getX(v) / S, y = pos.getY(v) / S, z = pos.getZ(v) / S;
                    ang[k] = arm ? Math.atan2(z + 0.088, y - 1.425) : Math.atan2(x, z + 0.045);
                }
                if (Math.max(ang[0], ang[1], ang[2]) - Math.min(ang[0], ang[1], ang[2]) > Math.PI) {
                    for (let k = 0; k < 3; k++) if (ang[k] < 0) ang[k] += TAU;
                }
            }
            for (let k = 0; k < 3; k++) {
                const v = tris[f + k], o = f + k;
                const nx = nrm.getX(v), ny = nrm.getY(v), nz = nrm.getZ(v);
                P[o * 3] = pos.getX(v) + nx * pad * S;
                P[o * 3 + 1] = pos.getY(v) + ny * pad * S;
                P[o * 3 + 2] = pos.getZ(v) + nz * pad * S;
                N[o * 3] = nx; N[o * 3 + 1] = ny; N[o * 3 + 2] = nz;
                for (let c = 0; c < 4; c++) {
                    SI[o * 4 + c] = si.getComponent(v, c);
                    SW[o * 4 + c] = sw.getComponent(v, c);
                }
                if (withUv) {
                    UV[o * 2] = (ang[k] * (arm ? 0.085 : 0.2)) / MAIL_TILE;
                    UV[o * 2 + 1] = ((arm ? pos.getX(v) : pos.getY(v)) / S) / MAIL_TILE;
                }
            }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(P, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
        g.setAttribute('skinIndex', new THREE.BufferAttribute(SI, 4));
        g.setAttribute('skinWeight', new THREE.BufferAttribute(SW, 4));
        if (UV) g.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
        return g;
    };

    const layers = { mail: shell(mail, MAIL_PAD, true), glove: shell(glove, GLOVE_PAD, false) };
    geo.setIndex(keep);
    geo.userData.knightLayers = layers;
    return layers;
}

// -----------------------------------------------------------------------------
// The harness
// -----------------------------------------------------------------------------

/**
 * What a pauldron hangs on: it sits at the shoulder joint, on the collar bone, and turns half as far as the
 * arm, so the plate covers the shoulder with the arm down and lifts clear when the arm is raised.
 * @param {THREE.Skeleton} skel
 * @param {Map<string, number>} boneIndex the skeleton's bones by plain name
 * @param {'left' | 'right'} side
 * @returns {{ pivot: THREE.Object3D, pre: THREE.Matrix4 }} `pre` puts things placed for the collar bone in its space
 */
export function shoulderPivot(skel, boneIndex, side) {
    const shoulderInv = skel.boneInverses[boneIndex.get(`${side}shoulder`)];
    const armBone = skel.bones[boneIndex.get(`${side}arm`)];
    const armRest = new THREE.Matrix4().copy(skel.boneInverses[boneIndex.get(`${side}arm`)]).invert().premultiply(shoulderInv);
    const restPos = new THREE.Vector3(), restQ = new THREE.Quaternion(), restS = new THREE.Vector3();
    armRest.decompose(restPos, restQ, restS);
    const pivot = new THREE.Object3D();
    pivot.name = `KnightPauldronPivot_${side}`;
    pivot.position.copy(restPos);
    skel.bones[boneIndex.get(`${side}shoulder`)].add(pivot);
    // The pivot reads the arm's pose whenever its own matrix is rebuilt, so it stays
    // right wherever the model is animated: in play, on the select screen, in cutscenes.
    const restInv = restQ.clone().invert();
    const swing = new THREE.Quaternion();
    pivot.updateMatrix = function updateMatrix() {
        swing.copy(armBone.quaternion).multiply(restInv);          // how far the arm has turned from rest
        this.quaternion.identity().slerp(swing, 0.5);
        THREE.Object3D.prototype.updateMatrix.call(this);
    };
    return { pivot, pre: new THREE.Matrix4().makeTranslation(-restPos.x, -restPos.y, -restPos.z) };
}

/**
 * Dresses the hero in the harness.
 * @param {THREE.Object3D} modelRoot the Brute model
 * @param {{ pbr: Function, tube: Function }} forge the forge's material and tapered-tube builders
 * @param {object} look the harness's colours; bareArms leaves the arms naked from the pauldron to the bracer
 * @returns {THREE.Material[] | null} the plate and mail materials, so the fighter's glow can reach them
 */
export function forgeKnightHarness(modelRoot, { pbr, tube }, {
    plate = 0x98a1ad, under = 0x626a75, trim = 0xd9a441, stone = 0x3aa2ff, stoneGlow = 0x1668e0, strap = 0x3a1e12, mail = 0x9aa0aa, glove = 0x2c1a12, bareArms = false,
} = {}) {
    let body = null;
    modelRoot.traverse((o) => {
        if (body || !o.isSkinnedMesh || Array.isArray(o.material)) return;
        if ((o.material.name || '').toLowerCase().includes('body_mat')) body = o;
    });
    if (!body) return null;
    const skel = body.skeleton;
    const boneIndex = new Map();
    skel.bones.forEach((b, i) => boneIndex.set(MixamoAnimRetargeter.normalizeBoneName(b.name), i));
    const limbs = ['shoulder', 'arm', 'forearm', 'hand', 'upleg', 'leg', 'foot', 'toebase'];
    const need = ['hips', 'spine', 'spine1', 'spine2', 'head', ...limbs.map((n) => `left${n}`), ...limbs.map((n) => `right${n}`)];
    if (need.some((n) => !boneIndex.has(n))) return null;

    // One gear unit in the mesh's own units: the height of the hips in bind pose.
    const hipsBind = new THREE.Matrix4().copy(skel.boneInverses[boneIndex.get('hips')]).invert();
    const S = Math.max(Math.abs(hipsBind.elements[13]), Math.abs(hipsBind.elements[14]));

    const tex = harnessTextures();
    const plateMat = (color, roughness) => {
        const m = new THREE.MeshStandardMaterial({
            color, roughness, metalness: 0.9, map: tex.plateMap, bumpMap: tex.plateBump, bumpScale: 0.012, side: THREE.DoubleSide,
        });
        m.envMapIntensity = 1.2;
        return m;
    };
    const steel = plateMat(plate, 0.55);        // the main plates: satin, so a spotlight does not burn out
    const shade = plateMat(under, 0.60);        // lames that sit underneath
    const gold = pbr(trim, 0.24, 0.92, 0x201000, 0.05, 'gold');
    const gem = pbr(stone, 0.12, 0.30, stoneGlow, 0.9);
    const leather = pbr(strap, 0.72, 0.16, 0, 0, 'wood');
    const mailMat = new THREE.MeshStandardMaterial({ color: mail, roughness: 0.60, metalness: 0.85, map: tex.mailMap, bumpMap: tex.mailBump, bumpScale: 0.035 });
    mailMat.envMapIntensity = 1.0;
    const gloveMat = new THREE.MeshStandardMaterial({ color: glove, roughness: 0.74, metalness: 0.06 });

    // --- Skinned layers -------------------------------------------------------
    const headBones = new Set();
    skel.bones[boneIndex.get('head')].traverse((o) => { const i = skel.bones.indexOf(o); if (i >= 0) headBones.add(i); });
    const layers = cutSkinnedLayers(body, S, headBones, bareArms);
    if (layers) {
        for (const [geo, mat, name] of [[layers.mail, mailMat, 'KnightMail'], [layers.glove, gloveMat, 'KnightGloves']]) {
            const mesh = new THREE.SkinnedMesh(geo, mat);
            mesh.name = name;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.frustumCulled = body.frustumCulled;
            body.parent.add(mesh);
            mesh.bind(skel, body.bindMatrix);
        }
    }

    // --- Plates ---------------------------------------------------------------
    const bindMatrix = (name) => new THREE.Matrix4().copy(skel.boneInverses[boneIndex.get(name)]).scale(V(S, S, S));
    const mountOn = (name, group, parent = null, pre = null) => {
        const m = bindMatrix(name);
        if (pre) m.premultiply(pre);
        m.decompose(group.position, group.quaternion, group.scale);
        (parent || skel.bones[boneIndex.get(name)]).add(group);
    };
    const set = () => new PlateSet(tube);
    const p = new THREE.Vector3();

    // Cuirass: breastplate and backplate in one shell, open under the arms and at the neck.
    const chest = (a, y, pad, out) => {
        trunkRing(y, a, pad, out);
        if (Math.cos(a) > 0) {
            // A full, rounded breast with a keel down the middle
            out.z += 0.024 * Math.sin(Math.PI * clamp01((y - 1.18) / 0.29)) * Math.cos(a) ** 2;
            out.z += 0.012 * Math.exp(-((out.x / 0.026) ** 2)) * smooth(1.19, 1.25, y) * (1 - smooth(1.40, 1.46, y));
        }
        return out;
    };
    const cuirassFn = (t, u, out) => {
        const a = (u - 0.5) * TAU;
        const front = Math.cos(a) > 0;
        const xr = Math.abs(0.25 * spow(Math.sin(a), 0.82));
        const armhole = smooth(0.10, 0.215, xr);
        const top = lerp(front ? 1.462 : 1.486, 1.305, armhole);
        const bot = 1.192 - (front ? 0.022 * Math.exp(-((xr / 0.08) ** 2)) : 0);
        return chest(a, lerp(bot, top, t), 0.028 + 0.008 * (1 - smooth(0, 0.1, t)), out);
    };
    const cuirass = set();
    cuirass.add(surface(cuirassFn, 14, 64, { closed: true, uRep: 3, vRep: 1 }), steel);
    cuirass.edge(cuirassFn, 1, 0.0065, gold, 72);
    cuirass.edge(cuirassFn, 0, 0.0075, gold, 56);
    // Storm crest on the breast: a blue stone in a gold boss, with a swept wing to each side
    chest(0, 1.372, 0.028, p);
    cuirass.prim(new THREE.SphereGeometry(0.032, 20, 14), gold, V(0, p.y, p.z + 0.002), [0, 0, 0], [1, 1, 0.35]);
    cuirass.prim(new THREE.SphereGeometry(0.016, 16, 12), gem, V(0, p.y, p.z + 0.011), [0, 0, 0], [1, 1.25, 0.6]);
    for (const side of [-1, 1]) {
        const wing = [[0.10, 1.375], [0.22, 1.390], [0.33, 1.412], [0.42, 1.432]].map(([a, y]) => { const q = chest(side * a, y, 0.028, new THREE.Vector3()); q.z += 0.003; return q; });
        cuirass.bar(wing, (t) => lerp(0.012, 0.004, t), gold, 8);
    }
    mountOn('spine2', cuirass.build());

    // Plackart and waist lame: each slides under the plate above as the back bends.
    const plackartFn = hoopFn(1.222, 1.118, 0.021, 0.023);
    const plackart = set();
    plackart.add(surface(plackartFn, 3, 56, { closed: true, uRep: 3, vRep: 0.4 }), shade);
    plackart.edge(plackartFn, 1, 0.005, steel, 56);
    mountOn('spine1', plackart.build());

    const waistFn = hoopFn(1.142, 1.058, 0.015, 0.018);
    const waist = set();
    waist.add(surface(waistFn, 3, 56, { closed: true, uRep: 3, vRep: 0.4 }), steel);
    waist.edge(waistFn, 1, 0.005, steel, 56);
    mountOn('spine', waist.build());

    // Sword belt and fauld on the hips
    const hipsSet = set();
    const beltPts = [];
    for (let i = 0; i <= 36; i++) beltPts.push(trunkRing(1.045, (i / 36) * TAU, 0.039, new THREE.Vector3()));
    hipsSet.add(tube(beltPts, () => 0.019, leather, 44, 10, 0.45, 1.85).geometry, leather);
    trunkRing(1.045, 0, 0.039, p);
    hipsSet.prim(new THREE.TorusGeometry(0.040, 0.010, 10, 24), gold, V(0, 1.045, p.z + 0.010), [0, 0, 0], [1.2, 0.9, 0.7]);
    hipsSet.prim(new THREE.SphereGeometry(0.033, 16, 12), gold, V(0, 1.045, p.z + 0.006), [0, 0, 0], [1.2, 0.9, 0.35]);
    hipsSet.prim(new THREE.SphereGeometry(0.015, 12, 10), gem, V(0, 1.045, p.z + 0.018), [0, 0, 0], [1, 1.2, 0.55]);
    const fauldUpper = hoopFn(1.032, 0.975, 0.017, 0.034);
    const fauldLower = hoopFn(0.992, 0.935, 0.030, 0.046, 0.03);
    hipsSet.add(surface(fauldUpper, 3, 56, { closed: true, uRep: 3, vRep: 0.3 }), shade);
    hipsSet.edge(fauldUpper, 1, 0.005, steel, 56);
    hipsSet.add(surface(fauldLower, 3, 56, { closed: true, uRep: 3, vRep: 0.3 }), steel);
    hipsSet.edge(fauldLower, 1, 0.006, gold, 64);
    mountOn('hips', hipsSet.build());

    // Gorget: a collar standing round the neck, spreading into a mantle over the shoulders.
    const gorgetFn = (t, u, out) => {
        const a = (u - 0.5) * TAU;
        const c = Math.cos(a), front = c > 0;
        const k = Math.pow(Math.abs(c), 1.5);
        const sx = spow(Math.sin(a), 0.82), sz = spow(c, 0.82);
        const x0 = 0.215 * sx, z0 = -0.060 + 0.172 * sz, y0 = 1.542 - (front ? 0.097 : 0.067) * k;
        const x1 = 0.122 * sx, z1 = -0.040 + 0.122 * sz, y1 = 1.553 + (front ? -0.058 : 0.022) * k;
        return out.set(lerp(x0, x1, t), lerp(y0, y1, t), lerp(z0, z1, t));
    };
    const gorget = set();
    gorget.add(surface(gorgetFn, 6, 56, { closed: true, uRep: 3, vRep: 0.5 }), steel);
    gorget.edge(gorgetFn, 1, 0.006, gold, 56);
    gorget.edge(gorgetFn, 0, 0.006, gold, 56);
    mountOn('spine2', gorget.build());

    // Shoulders. Each pauldron hangs on a pivot that turns half as far as the arm, so it
    // covers the shoulder with the arm down and lifts clear when the arm is raised.
    const pole = V(Math.cos(80 * D2R), Math.sin(80 * D2R), 0);
    const outer = V(1, 0, 0);
    const domeFn = capFn(SHOULDER, 0.140, pole, outer, 0, 62 * D2R);
    const lameFn = capFn(SHOULDER, 0.135, pole, outer, 58 * D2R, 79 * D2R, -115 * D2R, 115 * D2R);
    const crestFn = capFn(SHOULDER, 0.144, pole, outer, -60 * D2R, 60 * D2R, 90 * D2R, 90 * D2R);
    const pauldron = set();
    pauldron.add(surface(domeFn, 9, 32, { closed: true, uRep: 2, vRep: 0.6 }), steel);
    pauldron.edge(domeFn, 1, 0.0065, gold, 40);
    pauldron.add(surface(lameFn, 3, 24, { uRep: 1.5, vRep: 0.3 }), shade);
    pauldron.edge(lameFn, 1, 0.005, steel, 28);
    pauldron.edge(crestFn, 0, 0.006, gold, 24, true);

    // Arms: rerebrace and couter on the upper arm, vambrace on the forearm, gauntlet on the hand.
    const upperArm = set();
    const rerebraceFn = sleeveFn(UPPER_ARM, 0.292, 0.445);
    upperArm.add(surface(rerebraceFn, 4, 28, { closed: true, uRep: 2, vRep: 0.5 }), shade);
    upperArm.edge(rerebraceFn, 1, 0.005, steel, 28);
    const couterFn = capFn(ELBOW, 0.108, V(0.42, 0, -0.91), V(0, 1, 0), 0, 72 * D2R);
    upperArm.add(surface(couterFn, 7, 28, { closed: true, uRep: 2, vRep: 0.5 }), steel);
    upperArm.edge(couterFn, 1, 0.0055, gold, 32);
    upperArm.prim(new THREE.SphereGeometry(0.048, 18, 12), steel, V(ELBOW.x, ELBOW.y + 0.100, ELBOW.z), [0, 0, 0], [1, 0.22, 1]);
    upperArm.prim(new THREE.SphereGeometry(0.014, 12, 10), gold, V(ELBOW.x, ELBOW.y + 0.112, ELBOW.z));

    const forearm = set();
    const vambraceFn = sleeveFn(FOREARM, 0.505, 0.688);
    forearm.add(surface(vambraceFn, 5, 28, { closed: true, uRep: 2, vRep: 0.6 }), steel);
    forearm.edge(vambraceFn, 0, 0.0055, gold, 28);
    forearm.edge(vambraceFn, 1, 0.005, gold, 28);

    const hand = set();
    const cuffFn = sleeveFn(CUFF, 0.655, 0.732);
    hand.add(surface(cuffFn, 3, 28, { closed: true, uRep: 2, vRep: 0.3 }), steel);
    hand.edge(cuffFn, 0, 0.0055, gold, 28);
    const handPlateFn = (t, u, out) => {
        const a = (-82 + 164 * u) * D2R;
        return out.set(0.728 + 0.13 * t, lerp(1.424, 1.418, t) + lerp(0.054, 0.046, t) * Math.cos(a), lerp(-0.092, -0.088, t) + lerp(0.072, 0.080, t) * Math.sin(a));
    };
    hand.add(surface(handPlateFn, 4, 16, { uRep: 1, vRep: 0.4 }), shade);
    hand.edge(handPlateFn, 1, 0.006, gold, 16);

    // Legs: tasset, cuisse and poleyn on the thigh, greave on the shin, sabaton on the foot.
    const thigh = set();
    const tassetFn = (t, u, out) => {
        const a = (-28 + 126 * u) * D2R;
        const yBot = 0.705 + 0.075 * Math.pow(Math.abs(2 * u - 1), 1.5);
        const y = lerp(0.985, yBot, t);
        const k = (0.985 - y) / 0.28;
        return out.set(0.105 + (0.113 + 0.032 * k) * Math.sin(a), y, -0.005 + (0.150 + 0.022 * k) * Math.cos(a));
    };
    thigh.add(surface(tassetFn, 8, 20, { uRep: 1.2, vRep: 1 }), steel);
    thigh.edge(tassetFn, 1, 0.006, gold, 28);
    const cuisseFn = (t, u, out) => {
        const a = (-40 + 190 * u) * D2R;
        const zf = lerp(0.156, 0.136, t), zb = lerp(-0.152, -0.104, t);
        return out.set(0.106 + 0.125 * Math.sin(a), 0.795 - 0.2 * t, (zf + zb) / 2 + ((zf - zb) / 2) * Math.cos(a));
    };
    thigh.add(surface(cuisseFn, 5, 24, { uRep: 1.6, vRep: 0.8 }), shade);
    thigh.edge(cuisseFn, 1, 0.0055, steel, 28);
    const KNEE = V(0.108, 0.530, -0.005);
    const poleynFn = capFn(KNEE, 0.128, V(0, -0.42, 0.91), V(1, 0, 0), 0, 70 * D2R, 0, TAU, V(0.9, 1, 1));
    thigh.add(surface(poleynFn, 7, 28, { closed: true, uRep: 2, vRep: 0.5 }), steel);
    thigh.edge(poleynFn, 1, 0.006, gold, 32);
    thigh.prim(new THREE.SphereGeometry(0.050, 18, 12), steel, V(KNEE.x + 0.116, KNEE.y, KNEE.z - 0.006), [0, 0, 0], [0.2, 1, 1]);
    thigh.prim(new THREE.SphereGeometry(0.014, 12, 10), gold, V(KNEE.x + 0.127, KNEE.y, KNEE.z - 0.006));

    const shin = set();
    const greaveFn = (t, u, out) => {
        const a = (u - 0.5) * TAU;
        const c = Math.cos(a);
        const top = 0.455 + (c > 0 ? 0.04 * c * c : 0);
        const y = lerp(top, 0.155, t);
        const [cx, cz, rx, rz] = lookup(SHIN, y, _row);
        const x = rx * Math.sin(a);
        return out.set(cx + x, y, cz + rz * c + (c > 0 ? 0.008 * Math.exp(-((x / 0.022) ** 2)) : 0));
    };
    shin.add(surface(greaveFn, 8, 32, { closed: true, uRep: 2, vRep: 1 }), steel);
    shin.edge(greaveFn, 0, 0.006, gold, 36);
    shin.edge(greaveFn, 1, 0.006, gold, 32);

    const sabatonFn = (z0, z1) => (t, u, out) => {
        const z = lerp(z0, z1, t);
        const [w, h] = lookup(FOOT, z, _row);
        const a = (-90 + 180 * u) * D2R;
        return out.set(0.118 + w * Math.sin(a), 0.012 + (h - 0.012) * Math.cos(a), z);
    };
    const foot = set();
    const instepFn = sabatonFn(0.05, 0.125);
    foot.add(surface(instepFn, 4, 16, { uRep: 1, vRep: 0.4 }), steel);
    foot.edge(instepFn, 0.45, 0.005, shade, 16, false, 0.05, 0.95);
    foot.edge(instepFn, 1, 0.005, shade, 16, false, 0.05, 0.95);
    const toe = set();
    const toeFn = sabatonFn(0.115, 0.278);
    toe.add(surface(toeFn, 8, 16, { uRep: 1, vRep: 0.8 }), steel);
    toe.edge(toeFn, 0.32, 0.005, shade, 16, false, 0.05, 0.95);
    toe.edge(toeFn, 0.6, 0.005, shade, 16, false, 0.05, 0.95);

    // Mount both sides; the right is the mirror of the left.
    for (const [side, mirror] of [['left', false], ['right', true]]) {
        if (!bareArms) mountOn(`${side}arm`, upperArm.build(mirror));
        mountOn(`${side}forearm`, forearm.build(mirror));
        mountOn(`${side}hand`, hand.build(mirror));
        mountOn(`${side}upleg`, thigh.build(mirror));
        mountOn(`${side}leg`, shin.build(mirror));
        mountOn(`${side}foot`, foot.build(mirror));
        mountOn(`${side}toebase`, toe.build(mirror));

        const { pivot, pre } = shoulderPivot(skel, boneIndex, side);
        mountOn(`${side}shoulder`, pauldron.build(mirror), pivot, pre);
    }

    return [steel, shade, mailMat];
}
