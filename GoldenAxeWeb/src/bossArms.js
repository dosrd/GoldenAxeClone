import * as THREE from 'three';
import { makeFlame, firePalette, fireClock } from './fireFx.js';
import { VirtualLight } from './render/lights.js';
import { FireWhip, ChainHead, Embers, FireLine } from './lash.js';
import { WhipHand } from './whipHand.js';
import { leaveTrail } from './bladeTrail.js';

/**
 * The bosses' weapons, one to a man.
 *
 * Every rig keeps the contract of the two-hand rigs in characterForge.js: the origin sits in the
 * right palm, -Y runs down the haft through the left palm and +Y up to the head. On top of that a
 * rig here may carry
 *   oneHand  held in the right hand alone (the whip); stance says how he stands and strikes with it
 *   edges    1 if only +X cuts, 2 if -X does as well: fighter.js turns the weapon so that an edge leads the blow
 *   anchor   the point a lash or a chain hangs from
 *   lash     what hangs there (see lash.js)
 *   trail    the streak a blow leaves in the air (see bladeTrail.js)
 *   world    things placed in world coordinates; fighter.js puts them in a WorldGroup on its root
 *   tick     tick(dt, fighter), called every frame after the bearer has moved
 *
 * The surface helpers live in characterForge.js and are handed in through `forgeKit`.
 */

const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const _anchor = new THREE.Vector3();
const _at = new THREE.Vector3();
const _tan = new THREE.Vector3();
const _v = new THREE.Vector3();

/**
 * The forge's surface helpers, made ready for these weapons.
 * @param {{ pbr: Function, tube: Function, glow: Function, shadow: Function }} helpers from characterForge.js
 */
export function forgeKit(helpers) {
    return {
        ...helpers,
        // The forge winds its tubes so that only the far wall shows. Half sunk in another surface (an inlay,
        // a binding) they would be all but invisible, so here they are turned right side out.
        tube: (...args) => {
            const mesh = helpers.tube(...args);
            const { index } = mesh.geometry;
            for (let i = 0; i < index.count; i += 3) {
                const b = index.getX(i + 1);
                index.setX(i + 1, index.getX(i + 2));
                index.setX(i + 2, b);
            }
            mesh.geometry.computeVertexNormals();
            return mesh;
        },
    };
}

// =============================================================================
// Shapes and surfaces
// =============================================================================

/** A point on a cubic curve given as eight numbers. */
function cubic(p, t) {
    const a = (1 - t) ** 3, b = 3 * t * (1 - t) ** 2, c = 3 * t * t * (1 - t), d = t ** 3;
    return [a * p[0] + b * p[2] + c * p[4] + d * p[6], a * p[1] + b * p[3] + c * p[5] + d * p[7]];
}

/** One curve out of several cubics laid end to end. */
const chain = (...pieces) => (t) => {
    const f = Math.min(0.999999, t) * pieces.length;
    const i = Math.floor(f);
    return cubic(pieces[i], f - i);
};

/** The face of an axe bit between its four sides: `s` runs from the haft to the edge, `t` along the edge. */
function between({ root, edge, top, bottom }) {
    const p00 = cubic(top, 0), p10 = cubic(top, 1), p01 = cubic(bottom, 0), p11 = cubic(bottom, 1);
    return (s, t) => {
        const T = cubic(top, s), B = cubic(bottom, s), R = cubic(root, t), E = cubic(edge, t);
        const at = (i) => (1 - t) * T[i] + t * B[i] + (1 - s) * R[i] + s * E[i]
            - ((1 - s) * (1 - t) * p00[i] + s * (1 - t) * p10[i] + (1 - s) * t * p01[i] + s * t * p11[i]);
        return [at(0), at(1)];
    };
}

/** The face of a blade between its back and its edge; `t` runs from the hilt to the point. */
const across = (back, edge) => (s, t) => {
    const A = back(t), B = edge(t);
    return [lerp(A[0], B[0], s), lerp(A[1], B[1], s)];
};

/**
 * A blade as one smooth skin over both faces.
 * @param {(s: number, t: number) => number[]} at    the outline (see `between` and `across`)
 * @param {(s: number, t: number) => number} half    from the middle plane out to the face
 * @param {object} o s0, s1: which share of it to make, so the ground edge can be another metal
 */
function forge(at, half, mat, { ns = 10, nt = 34, s0 = 0, s1 = 1 } = {}) {
    const cols = nt + 1;
    const n = (ns + 1) * cols;
    const pos = new Float32Array(n * 6);
    const uv = new Float32Array(n * 4);
    const uv1 = new Float32Array(n * 4);
    const min = [1e9, 1e9], max = [-1e9, -1e9];
    for (let i = 0; i <= ns; i++) for (let j = 0; j <= nt; j++) {
        const s = lerp(s0, s1, i / ns);
        const t = 0.5 - 0.5 * Math.cos(Math.PI * (j / nt));        // closer together toward the ends
        const [x, y] = at(s, t);
        const h = Math.max(0.0007, half(s, t));
        const k = i * cols + j;
        for (const [o, z] of [[k, h], [n + k, -h]]) {
            pos[o * 3] = x; pos[o * 3 + 1] = y; pos[o * 3 + 2] = z;
            uv[o * 2] = x * 2.3 + 0.31; uv[o * 2 + 1] = y * 2.3 + 0.17;
        }
        min[0] = Math.min(min[0], x); min[1] = Math.min(min[1], y);
        max[0] = Math.max(max[0], x); max[1] = Math.max(max[1], y);
    }
    // A second set lays one picture over the whole blade (the cracks in scorched iron).
    const span = Math.max(max[0] - min[0], max[1] - min[1]) * 1.02;
    for (let k = 0; k < n * 2; k++) {
        uv1[k * 2] = (pos[k * 3] - min[0]) / span + 0.01;
        uv1[k * 2 + 1] = (pos[k * 3 + 1] - min[1]) / span + 0.01;
    }
    const idx = [];
    let turn = 0;
    for (let i = 0; i < ns; i++) for (let j = 0; j < nt; j++) {
        const a = i * cols + j, b = a + cols, c = a + 1;
        turn += (pos[b * 3] - pos[a * 3]) * (pos[c * 3 + 1] - pos[a * 3 + 1]) - (pos[b * 3 + 1] - pos[a * 3 + 1]) * (pos[c * 3] - pos[a * 3]);
    }
    for (let i = 0; i < ns; i++) for (let j = 0; j < nt; j++) {
        const a = i * cols + j, b = a + cols, c = a + 1, d = b + 1;
        const front = turn > 0 ? [a, b, c, b, d, c] : [a, c, b, b, c, d];
        idx.push(...front);
        for (let f = 0; f < 6; f += 3) idx.push(n + front[f], n + front[f + 2], n + front[f + 1]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, mat);
}

/** Rounds a forged face off toward the two sides it runs out at. */
const rounded = (t, p = 8) => Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(2 * t - 1), p)));

/**
 * An axe bit: a thick root drawn out thin, then a ground bevel of bright steel.
 * Returns the group and the curve of its cutting edge.
 */
function axeBit(sides, body, bright, { thick = 0.034, thin = 0.011, ground = 0.84 } = {}) {
    const at = between(sides);
    const g = new THREE.Group();
    g.add(forge(at, (s, t) => lerp(thick, thin, Math.pow(s / ground, 0.75)) * rounded(t), body, { s1: ground }));
    g.add(forge(at, (s, t) => lerp(thin, 0.0007, (s - ground) / (1 - ground)) * rounded(t), bright, { ns: 3, s0: ground }));
    return g;
}

/** A thin lit line along a curve in the plane of the blade; `t0`-`t1` is the stretch of it that shows. */
const litLine = (kit, curve, mat, r, { t0 = 0, t1 = 1, n = 18, z = 0, out = 0 } = {}) => {
    const pts = [];
    for (let i = 0; i <= n; i++) { const [x, y] = curve(lerp(t0, t1, i / n)); pts.push(V(x + out, y, typeof z === 'function' ? z(i / n) : z)); }
    return kit.tube(pts, (t) => r * (0.35 + 0.65 * Math.sin(Math.PI * clamp01(t))), mat, n * 2, 7);
};

let crackTex = null;
/** Fine branching cracks, bright on black: fire showing through scorched iron. */
function getCrackTexture() {
    if (crackTex) return crackTex;
    const s = 512;
    const c = document.createElement('canvas');
    c.width = c.height = s;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const crawl = (x, y, a, len, w) => {
        while (len > 0) {
            const step = 5 + rnd() * 9;
            a += (rnd() - 0.5) * 0.95;
            const nx = x + Math.cos(a) * step;
            const ny = y + Math.sin(a) * step;
            for (const [width, colour] of [[w * 6, 'rgba(255,70,10,0.09)'], [w * 2.6, 'rgba(255,110,25,0.28)'], [w, 'rgba(255,215,140,0.95)']]) {
                ctx.strokeStyle = colour;
                ctx.lineWidth = width;
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.lineTo(nx, ny);
                ctx.stroke();
            }
            if (rnd() < 0.2 && w > 0.8) crawl(nx, ny, a + (rnd() < 0.5 ? 1 : -1) * (0.6 + rnd() * 0.7), len * 0.5, w * 0.65);
            x = nx; y = ny; len -= step;
        }
    };
    for (let i = 0; i < 17; i++) crawl(rnd() * s, rnd() * s, rnd() * TAU, 120 + rnd() * 210, 1.5 + rnd() * 1.7);
    crackTex = new THREE.CanvasTexture(c);
    crackTex.colorSpace = THREE.SRGBColorSpace;
    crackTex.channel = 1;
    crackTex.anisotropy = 4;
    crackTex.userData.shared = true;
    return crackTex;
}

/** Iron with fire in its cracks. `heat` above 1 blooms. */
function emberIron(kit, hex, glowHex, heat = 2.2, roughness = 0.46) {
    const m = kit.pbr(hex, roughness, 0.82, 0x000000, 0, 'steel');
    m.emissive = new THREE.Color(glowHex);
    m.emissiveIntensity = heat;
    m.emissiveMap = getCrackTexture();        // its channel is 1: see `forge`
    return m;
}

const ring = (r, t, mat, y) => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(r, t, 10, 24), mat);
    m.rotation.x = Math.PI / 2;
    m.position.y = y;
    return m;
};

const rod = (r0, r1, from, to, mat, segs = 16) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, to - from, segs), mat);
    m.position.y = (from + to) / 2;
    return m;
};

/** A lathe-turned fitting; `pts` are [radius, height] pairs. */
const turned = (pts, mat, segs = 22) => new THREE.Mesh(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), segs), mat);

/** Leather thong wound round a haft from `from` to `to`, turn against turn. */
function wrap(r, from, to, turns, mat, thick = 0.007) {
    const around = 22;
    const n = turns * around;
    const pitch = (to - from) / (turns + 1);
    const across = [[0, 0], [0.12, 0.72], [0.5, 1], [0.88, 0.72], [1, 0]];
    const pos = [];
    const uv = [];
    const idx = [];
    for (let i = 0; i <= n; i++) {
        const a = (i / around) * TAU;
        for (const [k, high] of across) {
            const R = r + thick * high;
            pos.push(Math.cos(a) * R, from + (i / around + k) * pitch, -Math.sin(a) * R);
            uv.push(i / around, k * 0.2);
        }
        if (i < n) for (let j = 0; j < 4; j++) {
            const v = i * 5 + j;
            idx.push(v, v + 5, v + 1, v + 1, v + 5, v + 6);
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, mat);
}

/** A haft dressed for both hands: wood, iron rings, thong where each fist closes, a weighted foot. */
function haftFor({ grip, top, r = 0.031, tail = 0.22, wood, iron, thong, foot = 'cone' }) {
    const g = new THREE.Group();
    const bottom = -(grip + tail);
    g.add(rod(r * 1.1, r, bottom, top, wood, 18));
    g.add(wrap(r, -0.105, 0.105, 8, thong));
    g.add(wrap(r * 1.05, -grip - 0.105, -grip + 0.105, 8, thong));
    for (const y of [0.115, -0.115, -grip + 0.115, -grip - 0.115]) g.add(ring(r * 1.22, 0.0075, iron, y));
    if (foot === 'cone') {
        const f = turned([[0.001, -0.17], [0.018, -0.115], [0.04, -0.05], [0.046, -0.02], [0.037, 0.012], [0.034, 0.03]], iron);
        f.position.y = bottom;
        g.add(f);
    } else {
        const f = turned([[0.001, -0.075], [0.036, -0.062], [0.053, -0.03], [0.045, 0.002], [0.034, 0.022]], iron);
        f.position.y = bottom;
        g.add(f);
    }
    return g;
}

/**
 * Fire along the edges of a weapon. The lines are given in the weapon's own space, but the fire hangs in
 * the world, so a swing leaves it streaming behind the blade. It dies down with its bearer.
 * @param {Array<{at: THREE.Vector3[], tall: number}>} lines with any other setting FireLine takes
 * @param {object} o flames: single tongues (makeFlame) that go up and down with the rest; light and how bright
 */
function blaze(group, lines, palette, { flames = [], light = null, lightK = 0 } = {}) {
    const fires = lines.map(({ at, ...look }) => {
        let length = 0;
        for (let i = 1; i < at.length; i++) length += at[i].distanceTo(at[i - 1]);
        return {
            at, length, tall: look.tall, fire: new FireLine({ samples: at.length - 1, palette, ...look }),
            last: at.map(() => new THREE.Vector3()), drag: at.map(() => new THREE.Vector3()),
        };
    });
    const high = flames.map((f) => f.scale.y);
    const alpha = flames.map((f) => f.material.uniforms.uAlpha.value);
    let heat = 1;
    let started = false;
    return {
        meshes: fires.map((f) => f.fire.mesh),
        /** `want` is how hot it should burn (0 out, 1 normal); returns how hot it does. Call after the weapon has moved. */
        tick(dt, want) {
            heat += (want - heat) * Math.min(1, dt * 3.2);
            const size = group.matrixWorld.getMaxScaleOnAxis();
            for (const { at, length, tall, fire, last, drag } of fires) {
                fire.heat.value = heat;
                fire.tall.value = tall * size * (0.35 + 0.65 * heat);
                fire.length.value = length * size;
                fire.mesh.visible = heat > 0.03;
                for (let i = 0; i < at.length; i++) {
                    _at.copy(at[i]).applyMatrix4(group.matrixWorld);
                    _v.copy(last[i]).sub(_at);
                    if (!started || dt <= 0 || _v.lengthSq() > 4) _v.set(0, 0, 0);
                    else _v.multiplyScalar(0.045 / Math.max(dt, 0.006)).clampLength(0, 0.55 * size);
                    if (dt > 0) drag[i].lerp(_v, Math.min(1, dt * 18));
                    last[i].copy(_at);
                    _tan.copy(at[Math.min(at.length - 1, i + 1)]).sub(at[Math.max(0, i - 1)]).transformDirection(group.matrixWorld);
                    fire.set(i, _at, _tan, drag[i]);
                }
                fire.done();
            }
            started = true;
            flames.forEach((f, i) => {
                f.scale.y = Math.max(0.01, high[i] * heat);
                f.material.uniforms.uAlpha.value = alpha[i] * Math.min(1, heat);
                f.visible = heat > 0.03;
            });
            if (light) light.intensity = lightK * Math.min(1.5, heat) * (0.9 + 0.1 * Math.sin(fireClock.value * 19));
            return heat;
        },
    };
}

/** Points along a plane curve, put where the weapon's head sits. */
const along = (curve, n, y = 0, size = 1, t0 = 0, t1 = 1) => {
    const pts = [];
    for (let i = 0; i <= n; i++) { const [px, py] = curve(lerp(t0, t1, i / n)); pts.push(V(px * size, y + py * size)); }
    return pts;
};
const mirrored = (sides) => Object.fromEntries(Object.entries(sides).map(([k, p]) => [k, p.map((v, i) => (i % 2 ? v : -v))]));

/** How hot a weapon should burn for what its bearer is doing. */
function temper(f) {
    if (f.state === 'DEAD') return 0;
    if (f.state === 'KNOCKDOWN') return 0.5;
    return f.enraged ? 1.4 : f.state === 'SPECIAL' || f.state === 'SLAM_WINDUP' || f.state === 'WINDUP' ? 1.25 : 1;
}

/** Sparks that leave a weapon in the world, so they hang where it has been. */
function sparksFrom(group, points, palette, rate = 16) {
    const embers = new Embers(40, palette);
    const last = points.map(() => new THREE.Vector3());
    let started = false;
    return {
        mesh: embers.mesh,
        tick(dt, heat) {
            if (dt <= 0) return;
            let speed = 0;
            points.forEach((p, i) => {
                _at.copy(p).applyMatrix4(group.matrixWorld);
                if (started) speed = Math.max(speed, _at.distanceTo(last[i]) / dt);
                last[i].copy(_at);
            });
            started = true;
            embers.owed += dt * heat * (rate + Math.min(90, speed * 8));
            while (embers.owed >= 1) {
                embers.owed -= 1;
                _at.copy(last[Math.floor(Math.random() * last.length)]);
                _at.x += (Math.random() - 0.5) * 0.2;
                _at.y += (Math.random() - 0.5) * 0.2;
                embers.emit(_at, (Math.random() - 0.5) * 0.9, 0.6 + Math.random() * 1.2, (Math.random() - 0.5) * 0.9, 0.4 + Math.random() * 0.7, 0.012 + Math.random() * 0.016);
            }
            embers.update(dt);
        },
    };
}

// =============================================================================
// MALCHOR: the Firebrand. One great bearded blade of scorched iron, its edge still in the forge.
// =============================================================================
export function buildFirebrand(kit, { grip = 0.5, size = 1 } = {}) {
    const group = new THREE.Group();
    const top = 1.02 * size;
    const wood = kit.pbr(0x1a1210, 0.86, 0.06, 0, 0, 'wood');
    const iron = kit.pbr(0x2b2725, 0.5, 0.86, 0, 0, 'steel');
    const thong = kit.pbr(0x3a1d12, 0.82, 0.05);
    const scorched = emberIron(kit, 0x3a322f, 0xff4a0c, 2.3);
    const heated = kit.pbr(0x6a3a26, 0.4, 0.85, 0xff4a0c, 0.55, 'steel');
    const hot = kit.glow(0xff9a2a, 2.3);
    group.add(haftFor({ grip, top, wood, iron, thong }));

    const headY = top - 0.2 * size;
    const head = new THREE.Group();
    head.position.y = headY;
    head.scale.setScalar(size);
    const BIT = {
        root: [0.02, 0.11, 0.02, 0.04, 0.02, -0.05, 0.02, -0.12],
        top: [0.02, 0.11, 0.12, 0.13, 0.22, 0.26, 0.335, 0.44],
        edge: [0.335, 0.44, 0.50, 0.23, 0.545, -0.12, 0.40, -0.47],
        bottom: [0.02, -0.12, 0.17, -0.10, 0.31, -0.19, 0.40, -0.47],
    };
    const FLUKE = {
        root: [-0.02, 0.085, -0.02, 0.03, -0.02, -0.03, -0.02, -0.075],
        top: [-0.02, 0.085, -0.11, 0.10, -0.21, 0.07, -0.31, -0.06],
        edge: [-0.31, -0.06, -0.31, -0.06, -0.31, -0.06, -0.31, -0.06],
        bottom: [-0.02, -0.075, -0.13, -0.02, -0.21, 0.0, -0.31, -0.06],
    };
    head.add(axeBit(BIT, scorched, heated, { thick: 0.04, thin: 0.013 }));
    head.add(forge(between(FLUKE), (s, t) => lerp(0.036, 0.008, s) * rounded(t), scorched, { ns: 12, nt: 16 }));
    // The edge, white-hot
    head.add(litLine(kit, (t) => cubic(BIT.edge, t), hot, 0.0115, { n: 22, out: 0.006 }));
    // Socket and spike
    head.add(turned([[0.048, -0.155], [0.058, -0.13], [0.052, -0.06], [0.055, 0.0], [0.052, 0.06], [0.06, 0.13], [0.05, 0.155], [0.036, 0.17], [0.026, 0.26], [0.001, 0.44]], iron));
    for (const y of [-0.142, 0.142]) head.add(ring(0.058, 0.0075, hot, y));
    group.add(head);
    // Langets riveted down the haft
    for (const z of [-1, 1]) {
        const strap = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.34 * size, 0.008), iron);
        strap.position.set(0, headY - 0.3 * size, z * 0.032);
        group.add(strap);
        for (const y of [-0.2, -0.3, -0.4]) {
            const rivet = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 8, 6), iron);
            rivet.position.set(0, headY + y * size, z * 0.038);
            group.add(rivet);
        }
    }
    kit.shadow(group);

    const palette = firePalette(0xff5a12, 0xffe890);
    const flames = [[0.28, -0.12, 0.34, 0.86], [0.14, -0.06, 0.26, 0.62]].map(([x, y, w, h]) => {
        const f = makeFlame({ palette, width: w * size, height: h * size, intensity: 1.5, speed: 1.6, alpha: 0.8 });
        f.position.set(x * size, headY + y * size, 0);
        group.add(f);
        return f;
    });
    // The light hangs off the cutting edge, in the plane of the blade, where it cannot burn out its faces.
    const light = new VirtualLight(0xff7a2a, 20, 7, 1.7);
    light.position.set(0.86 * size, headY + 0.1 * size, 0);
    group.add(light);
    const crest = [...along((t) => cubic(FLUKE.top, 1 - t), 6, headY, size), ...along((t) => cubic(BIT.top, t), 12, headY, size, 0.12)];
    const fire = blaze(group, [
        { at: crest, tall: 0.34, ends: [0.45, 1], fade: [0.08, 0.02] },
        { at: along((t) => cubic(BIT.edge, t), 18, headY, size), tall: 0.26, ends: [1, 0.4], fade: [0.02, 0.12] },
    ], palette, { flames, light, lightK: 20 });
    const sparks = sparksFrom(group, [V(0.36 * size, headY + 0.3 * size), V(0.47 * size, headY), V(0.4 * size, headY - 0.35 * size)], palette, 12);
    return leaveTrail({
        group, bladeLen: top, isAxe: true, autoGrip: true, edges: 1, world: [...fire.meshes, sparks.mesh],
        tick: (dt, f) => {
            const heat = fire.tick(dt, temper(f));
            scorched.emissiveIntensity = 2.3 * (0.1 + 0.9 * heat);
            heated.emissiveIntensity = 0.55 * heat;
            sparks.tick(dt, heat);
        },
    }, { from: headY - 0.44 * size, to: headY + 0.43 * size, hot: 0xffcf7a, body: 0xff4a0c, burn: 1, life: 0.26, gain: 1.4 });
}

// =============================================================================
// THE TWIN REAVERS: two axes, one mind. One brother's has two crescent bits, the other's a beard and a beak.
// =============================================================================
export function buildReaverAxe(kit, { grip = 0.5, size = 1, twin = 0, glowHex = 0x58b4ff } = {}) {
    const group = new THREE.Group();
    const top = (twin ? 1.12 : 1.0) * size;
    const wood = kit.pbr(0x3a2a1e, 0.8, 0.08, 0, 0, 'wood');
    const iron = kit.pbr(0x4a5262, 0.34, 0.92, 0, 0, 'steel');
    const thong = kit.pbr(0x1d2530, 0.84, 0.05);
    const steel = kit.pbr(0x8496ae, 0.3, 0.94, 0, 0, 'steel');
    const bright = kit.pbr(0xe6f0fc, 0.14, 0.97);
    const lit = kit.glow(glowHex, 1.9);
    group.add(haftFor({ grip, top, wood, iron, thong, foot: twin ? 'cone' : 'ball' }));
    const headY = top - 0.2 * size;
    const head = new THREE.Group();
    head.position.y = headY;
    head.scale.setScalar(size);
    const inlay = (sides, s0, z, t0 = 0.16, t1 = 0.84) => {
        const at = between(sides);
        for (const f of [-1, 1]) head.add(litLine(kit, (t) => at(s0, t), lit, 0.0052, { t0, t1, n: 16, z: f * z }));
    };
    if (!twin) {
        const CRESCENT = {
            root: [0.02, 0.085, 0.02, 0.03, 0.02, -0.03, 0.02, -0.085],
            top: [0.02, 0.085, 0.12, 0.10, 0.20, 0.20, 0.30, 0.37],
            edge: [0.30, 0.37, 0.46, 0.14, 0.46, -0.14, 0.30, -0.37],
            bottom: [0.02, -0.085, 0.12, -0.10, 0.20, -0.20, 0.30, -0.37],
        };
        for (const sides of [CRESCENT, mirrored(CRESCENT)]) {
            head.add(axeBit(sides, steel, bright));
            head.add(litLine(kit, (t) => cubic(sides.edge, t), lit, 0.008, { n: 18 }));
            inlay(sides, 0.6, 0.0195);
        }
        head.add(turned([[0.046, -0.15], [0.058, -0.12], [0.05, -0.04], [0.054, 0], [0.05, 0.04], [0.058, 0.12], [0.046, 0.15], [0.03, 0.17], [0.022, 0.25], [0.001, 0.38]], iron));
    } else {
        const BEARD = {
            root: [0.02, 0.07, 0.02, 0.02, 0.02, -0.04, 0.02, -0.085],
            top: [0.02, 0.07, 0.10, 0.08, 0.22, 0.12, 0.33, 0.28],
            edge: [0.33, 0.28, 0.46, 0.03, 0.48, -0.27, 0.34, -0.57],
            bottom: [0.02, -0.085, 0.15, -0.08, 0.27, -0.20, 0.34, -0.57],
        };
        const BEAK = {
            root: [-0.02, 0.06, -0.02, 0.02, -0.02, -0.02, -0.02, -0.06],
            top: [-0.02, 0.06, -0.12, 0.06, -0.26, 0.04, -0.38, -0.05],
            edge: [-0.38, -0.05, -0.38, -0.05, -0.38, -0.05, -0.38, -0.05],
            bottom: [-0.02, -0.06, -0.12, -0.03, -0.26, -0.01, -0.38, -0.05],
        };
        head.add(axeBit(BEARD, steel, bright));
        head.add(litLine(kit, (t) => cubic(BEARD.edge, t), lit, 0.008, { n: 20 }));
        inlay(BEARD, 0.6, 0.0195);
        head.add(forge(between(BEAK), (s, t) => lerp(0.04, 0.005, s) * rounded(t, 4), steel, { ns: 12, nt: 14 }));
        head.add(turned([[0.044, -0.15], [0.054, -0.12], [0.048, -0.03], [0.052, 0.02], [0.054, 0.11], [0.042, 0.14], [0.026, 0.16]], iron));
        const POINT = [[0, 0.14, -0.05, 0.2, -0.062, 0.28, 0, 0.52], [0, 0.14, 0.05, 0.2, 0.062, 0.28, 0, 0.52]].map((p) => (t) => cubic(p, t));
        head.add(forge(across(...POINT), (s, t) => 0.02 * (1 - Math.abs(2 * s - 1)) * (1 - 0.7 * t) + 0.001, bright, { ns: 8, nt: 20 }));
    }
    group.add(head);
    kit.shadow(group);
    const light = new VirtualLight(glowHex, 7, 5, 1.8);
    light.position.set(0.8 * size, headY, 0);
    group.add(light);
    return leaveTrail({ group, bladeLen: top, isAxe: true, autoGrip: true, edges: twin ? 1 : 2, tick: (dt, f) => { light.intensity = 7 * Math.min(1.4, temper(f)); } },
        { from: headY - (twin ? 0.54 : 0.36) * size, to: headY + (twin ? 0.48 : 0.37) * size, hot: 0xeaf5ff, body: glowHex, gain: 1.15 });
}

// =============================================================================
// THE ENFORCER: the headsman's axe. A crescent of bronze held off its haft by three arms with two open eyes
// between them, the way axes were cast in that country before there was iron.
// =============================================================================
export function buildHeadsmanAxe(kit, { grip = 0.5, size = 1 } = {}) {
    const group = new THREE.Group();
    const top = 1.25 * size;
    const wood = kit.pbr(0x1e1612, 0.82, 0.06, 0, 0, 'wood');
    const thong = kit.pbr(0x4c1611, 0.84, 0.05);
    const bronze = kit.pbr(0x94602f, 0.36, 0.92, 0, 0, 'steel');
    const bright = kit.pbr(0xf4d8a6, 0.16, 0.97);
    const dark = kit.pbr(0x24150c, 0.62, 0.6);
    group.add(haftFor({ grip, top, wood, iron: bronze, thong, foot: 'ball' }));
    const headY = 0.81 * size;
    const head = new THREE.Group();
    head.position.y = headY;
    head.scale.setScalar(size);
    const MOON = {
        root: [0.05, 0.36, 0.30, 0.27, 0.30, -0.28, 0.05, -0.385],
        top: [0.05, 0.36, 0.054, 0.39, 0.06, 0.42, 0.065, 0.45],
        edge: [0.065, 0.45, 0.60, 0.38, 0.60, -0.41, 0.065, -0.49],
        bottom: [0.05, -0.385, 0.054, -0.42, 0.06, -0.455, 0.065, -0.49],
    };
    const ARM = {
        root: [0.015, 0.07, 0.015, 0.03, 0.015, -0.05, 0.015, -0.09],
        top: [0.015, 0.07, 0.08, 0.026, 0.17, 0.026, 0.262, 0.088],
        edge: [0.262, 0.088, 0.268, 0.03, 0.268, -0.05, 0.262, -0.108],
        bottom: [0.015, -0.09, 0.08, -0.046, 0.17, -0.046, 0.262, -0.108],
    };
    const face = between(MOON);
    head.add(axeBit(MOON, bronze, bright, { thick: 0.025, thin: 0.013, ground: 0.8 }));
    head.add(forge(between(ARM), (s, t) => lerp(0.032, 0.021, s) * rounded(t, 5), bronze, { ns: 10, nt: 12 }));
    // Lines cut along the back of it and above the ground edge, and a row of rivets down the middle
    for (const f of [-1, 1]) {
        for (const [s, z, from] of [[0.13, 0.0225, 0.1], [0.7, 0.0138, 0.14]]) head.add(litLine(kit, (t) => face(s, t), dark, 0.0058, { t0: from, t1: 1 - from, n: 22, z: f * z }));
        for (const t of [0.26, 0.38, 0.5, 0.62, 0.74]) {
            const [x, y] = face(0.42, t);
            const rivet = new THREE.Mesh(new THREE.SphereGeometry(0.0125, 10, 8), bright);
            rivet.position.set(x, y, f * 0.0155);
            rivet.scale.z = 0.6;
            head.add(rivet);
        }
    }
    for (const y of [0.405, -0.01, -0.437]) {
        const socket = turned([[0.033, -0.07], [0.049, -0.056], [0.044, -0.03], [0.046, 0], [0.044, 0.03], [0.049, 0.056], [0.033, 0.07]], bronze);
        socket.position.y = y;
        head.add(socket);
    }
    // Behind it a hammer's face, for those who are only to be taught
    const poll = turned([[0.034, 0.02], [0.034, 0.07], [0.05, 0.095], [0.064, 0.115], [0.066, 0.165], [0.054, 0.18], [0.001, 0.183]], bronze, 8);
    poll.rotation.z = Math.PI / 2;
    poll.position.y = -0.01;
    head.add(poll);
    group.add(head);
    const cap = turned([[0.034, -0.03], [0.047, -0.012], [0.045, 0.02], [0.028, 0.05], [0.019, 0.066], [0.024, 0.084], [0.012, 0.104], [0.001, 0.108]], bronze);
    cap.position.y = top;
    group.add(cap);
    kit.shadow(group);
    return leaveTrail({ group, bladeLen: top, isAxe: true, autoGrip: true, edges: 1 },
        { from: headY - 0.47 * size, to: headY + 0.45 * size, hot: 0xfff0d4, body: 0xd08a48, life: 0.17, gain: 1.05 });
}

// =============================================================================
// ZERETH: the Ford Glaive. A sword's blade on a spear's haft.
// =============================================================================
export function buildGlaive(kit, { grip = 0.42, size = 1, accent = 0x2e7cb4, glowHex = 0x58c8ff } = {}) {
    const group = new THREE.Group();
    const top = 0.74 * size;
    const lacquer = kit.pbr(0x16222e, 0.42, 0.2, 0, 0, 'wood');
    const gold = kit.pbr(0xe6b64a, 0.24, 0.94, 0, 0, 'gold');
    const steel = kit.pbr(0x93a8c0, 0.24, 0.95, 0, 0, 'steel');
    const bright = kit.pbr(0xeaf4ff, 0.12, 0.97);
    const lit = kit.glow(glowHex, 2.0);
    const thong = kit.pbr(0x24506e, 0.8, 0.05);
    group.add(haftFor({ grip, top, r: 0.028, tail: 0.5, wood: lacquer, iron: gold, thong }));

    const head = new THREE.Group();
    head.position.y = top - 0.03;
    head.scale.setScalar(size);
    head.add(turned([[0.03, -0.12], [0.044, -0.10], [0.036, -0.06], [0.04, 0.0], [0.056, 0.035], [0.05, 0.06], [0.03, 0.08]], gold));
    // Single-edged, swept back, with a spur behind
    const back = chain([-0.034, 0.05, -0.04, 0.2, -0.066, 0.36, -0.046, 0.54], [-0.046, 0.54, -0.026, 0.72, 0.035, 0.90, 0.135, 1.05]);
    const edge = chain([0.04, 0.05, 0.065, 0.12, 0.11, 0.20, 0.135, 0.33], [0.135, 0.33, 0.185, 0.56, 0.172, 0.84, 0.135, 1.05]);
    const blade = across(back, edge);
    const half = (s, t) => 0.017 * (1 - 0.55 * t) * Math.min(1, 0.55 + s * 6) * (s > 0.64 ? 1 - ((s - 0.64) / 0.36) * 0.96 : 1);
    head.add(forge(blade, half, steel, { ns: 10, nt: 44, s1: 0.64 }), forge(blade, half, bright, { ns: 4, nt: 44, s0: 0.64 }));
    const SPUR = {
        root: [-0.045, 0.40, -0.05, 0.34, -0.045, 0.28, -0.04, 0.23],
        top: [-0.045, 0.40, -0.10, 0.38, -0.15, 0.31, -0.19, 0.16],
        edge: [-0.19, 0.16, -0.19, 0.16, -0.19, 0.16, -0.19, 0.16],
        bottom: [-0.04, 0.23, -0.10, 0.26, -0.15, 0.24, -0.19, 0.16],
    };
    head.add(forge(between(SPUR), (s, t) => lerp(0.013, 0.003, s) * rounded(t), steel, { ns: 10, nt: 14 }));
    // A line of water-light let into both faces
    for (const f of [-1, 1]) head.add(litLine(kit, (t) => blade(0.36, t), lit, 0.0062, { t0: 0.08, t1: 0.86, n: 22, z: (k) => f * (half(0.36, 0.08 + 0.78 * k) + 0.001) }));
    const boss = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12), kit.pbr(glowHex, 0.12, 0.2, glowHex, 0.9));
    boss.scale.set(1, 1, 1.35);
    boss.position.y = 0.015;
    head.add(boss);
    group.add(head);

    // Horsehair bound under the blade: strands that hang and swing on a spring
    const hair = new THREE.Group();
    hair.position.y = top - 0.15;
    const tones = [1, 0.62, 0.4].map((k) => kit.pbr(new THREE.Color(accent).multiplyScalar(k).getHex(), 0.7, 0.04));
    for (let i = 0; i < 26; i++) {
        const a = (i / 26) * TAU * 2;
        const r = i < 13 ? 0.028 : 0.018;
        const l = 0.21 + ((i * 7) % 5) * 0.014;
        hair.add(kit.tube([V(Math.cos(a) * r, 0, Math.sin(a) * r), V(Math.cos(a) * r * 2.0, -l * 0.42, Math.sin(a) * r * 2.0), V(Math.cos(a) * r * 1.8, -l, Math.sin(a) * r * 1.8)],
            (t) => 0.0078 * (1 - t * 0.75), tones[i % 3], 7, 5));
    }
    group.add(hair, ring(0.036, 0.009, gold, top - 0.145));
    kit.shadow(group);
    const light = new VirtualLight(glowHex, 8, 5, 1.8);
    light.position.set(0.1, top + 1.35 * size, 0);
    group.add(light);

    const lean = new THREE.Vector3(0, -1, 0);
    const rate = new THREE.Vector3();
    const down = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const last = new THREE.Vector3();
    let started = false;
    return leaveTrail({
        group, bladeLen: top + 1.0 * size, isAxe: false, autoGrip: true, edges: 1,
        tick: (dt, f) => {
            light.intensity = 8 * Math.min(1.4, temper(f));
            if (dt <= 0) return;
            // Which way is down for the hair: its own weight, less the way it is being swung.
            hair.getWorldPosition(_at);
            _v.copy(last).sub(_at).divideScalar(Math.max(dt, 0.008));
            last.copy(_at);
            if (!started) { _v.set(0, 0, 0); started = true; }
            down.set(0, -1, 0).addScaledVector(_v.clampLength(0, 14), 0.16);
            down.applyQuaternion(group.getWorldQuaternion(q).invert()).normalize();
            const h = Math.min(dt, 0.034);
            rate.addScaledVector(down.sub(lean), 95 * h).multiplyScalar(Math.max(0, 1 - 8 * h));
            lean.addScaledVector(rate, h);
            if (lean.lengthSq() < 0.01) lean.set(0, -1, 0);
            hair.quaternion.setFromUnitVectors(_tan.set(0, -1, 0), down.copy(lean).normalize());
        },
    }, { from: top + 0.22 * size, to: top + 1.01 * size, hot: 0xf0faff, body: glowHex, gain: 1.15 });
}

// =============================================================================
// THE GRAVE KING: the Barrow Blade. A king's burial sword, broad as a spade, with cold fire in it.
// =============================================================================
export function buildBarrowBlade(kit, { grip = 0.3, size = 1, glowHex = 0x38ffb4 } = {}) {
    const group = new THREE.Group();
    const bronze = kit.pbr(0x8a7a48, 0.42, 0.88, 0x06261c, 0.5, 'gold');
    const iron = emberIron(kit, 0x6d8f82, glowHex, 1.15, 0.36);
    const worn = kit.pbr(0xb8d6c8, 0.3, 0.92, 0x0c5a44, 0.35, 'steel');
    const lit = kit.glow(glowHex, 1.9);
    const bone = kit.pbr(0xcabf9e, 0.62, 0.02);
    const bottom = -(grip + 0.18);
    group.add(rod(0.029, 0.026, bottom, 0.08, kit.pbr(0x2a241e, 0.85, 0.05, 0, 0, 'wood')));
    group.add(wrap(0.0275, bottom + 0.02, 0.06, 18, kit.pbr(0x4b4436, 0.86, 0.04)));
    const knob = turned([[0.001, -0.10], [0.03, -0.088], [0.058, -0.045], [0.05, 0], [0.03, 0.022]], bronze, 8);
    knob.position.y = bottom;
    group.add(knob);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.026, 14, 10), lit);
    eye.scale.z = 1.6;
    eye.position.y = bottom - 0.045;
    group.add(eye);

    const top = new THREE.Group();
    top.position.y = 0.085;
    top.scale.setScalar(size);
    // Guard: two rams' horns of old bronze curling toward the point
    for (const s of [-1, 1]) {
        top.add(kit.tube([V(0, 0.0), V(s * 0.12, -0.012), V(s * 0.235, 0.015), V(s * 0.27, 0.09), V(s * 0.215, 0.13), V(s * 0.175, 0.095)], (t) => 0.034 * (1 - t * 0.72), bronze, 30, 12));
        for (let i = 0; i < 3; i++) {
            const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.055, 7), bone);
            tooth.position.set(s * (0.085 + i * 0.05), 0.035 + i * 0.004, 0);
            top.add(tooth);
        }
    }
    top.add(turned([[0.04, -0.03], [0.062, -0.012], [0.066, 0.012], [0.05, 0.04], [0.03, 0.05]], bronze));
    // The blade swells toward the point and ends where it broke, its edges notched by old wars.
    const L = 1.4;
    const notch = (t, at, deep) => deep * Math.exp(-(((t - at) / 0.011) ** 2));
    const left = chain([-0.062, 0.02, -0.07, 0.35, -0.095, 0.62, -0.128, 0.94], [-0.128, 0.94, -0.138, 1.08, -0.12, 1.21, -0.045, L - 0.06]);
    const right = chain([0.062, 0.02, 0.07, 0.33, 0.09, 0.62, 0.128, 0.94], [0.128, 0.94, 0.142, 1.1, 0.105, 1.25, 0.012, L]);
    const face = across(
        (t) => { const [x, y] = left(t); return [x + notch(t, 0.41, 0.014) + notch(t, 0.72, 0.02), y]; },
        (t) => { const [x, y] = right(t); return [x - notch(t, 0.3, 0.012) - notch(t, 0.56, 0.022) - notch(t, 0.6, 0.012), y]; },
    );
    const half = (s, t) => {
        const u = Math.abs(2 * s - 1);
        const body = 0.022 * (1 - 0.35 * t);
        const hollow = 0.011 * Math.exp(-((u / 0.34) ** 2)) * (1 - clamp01((t - 0.8) / 0.12));
        return u < 0.72 ? body * (1 - 0.35 * (u / 0.72) ** 2) - hollow : body * 0.65 * (1 - (u - 0.72) / 0.28);
    };
    top.add(forge(face, half, iron, { ns: 16, nt: 90, s0: 0.14, s1: 0.86 }));
    top.add(forge(face, half, worn, { ns: 3, nt: 90, s1: 0.14 }), forge(face, half, worn, { ns: 3, nt: 90, s0: 0.86 }));
    // Letters of a name nobody can read any more, cut into the hollow
    const runes = [[0.2, 0], [0.34, 1], [0.48, 2], [0.62, 0], [0.76, 2], [0.9, 1], [1.04, 0]];
    for (const z of [-1, 1]) for (const [y, kind] of runes) {
        const k = 0.75 + y * 0.35;
        const strokes = kind === 0 ? [[-0.02, -0.035, -0.02, 0.035], [-0.02, 0.035, 0.022, 0.004]] : kind === 1 ? [[0, -0.038, 0, 0.038], [-0.024, 0.016, 0.024, -0.016]] : [[-0.022, -0.034, 0, 0.034], [0, 0.034, 0.022, -0.034]];
        for (const [x0, y0, x1, y1] of strokes) {
            const a = V(x0 * k, y + y0 * k, z * 0.0155), b = V(x1 * k, y + y1 * k, z * 0.0155);
            const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.0046, 0.0046, a.distanceTo(b), 5), lit);
            bar.position.copy(a).add(b).multiplyScalar(0.5);
            bar.quaternion.setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize());
            top.add(bar);
        }
    }
    group.add(top);
    kit.shadow(group);

    const palette = firePalette(glowHex, 0xd8fff0);
    const light = new VirtualLight(glowHex, 15, 6.5, 1.7);
    light.position.set(0, 0.085 + (L + 0.45) * size, 0);
    group.add(light);
    const round = [...along(left, 20, 0.085, size, 0.22, 1), ...along(right, 20, 0.085, size, 1, 0.22)];
    const fire = blaze(group, [{ at: round, tall: 0.22, intensity: 1.1, ends: [0.4, 0.4], fade: [0.4, 0.4] }], palette, { light, lightK: 15 });
    const sparks = sparksFrom(group, [V(0, 0.6 * size), V(0.08, 1.0 * size), V(0, 1.4 * size)], palette, 8);
    return leaveTrail({
        group, bladeLen: L * size, isAxe: false, autoGrip: true, edges: 2, world: [...fire.meshes, sparks.mesh],
        tick: (dt, f) => { const heat = fire.tick(dt, temper(f)); iron.emissiveIntensity = 1.15 * (0.1 + 0.9 * heat); sparks.tick(dt, heat); },
    }, { from: 0.085 + 0.42 * size, to: 0.085 + 1.37 * size, hot: 0xb4ffe0, body: 0x18d890, burn: 1, life: 0.28, gain: 1.1 });
}

// =============================================================================
// HADRAK: Ruin. Black iron as long as a man, barbed like a harpoon, with the furnace still running down the middle of it.
// =============================================================================
export function buildRuin(kit, { grip = 0.44, size = 1, glowHex = 0xff4a10 } = {}) {
    const group = new THREE.Group();
    const iron = kit.pbr(0x343036, 0.44, 0.9, 0, 0, 'steel');
    const burnt = emberIron(kit, 0x3b3032, 0xff3a08, 1.5, 0.42);
    const ground = kit.pbr(0xa39590, 0.26, 0.94, 0x3a0a00, 0.35, 'steel');
    const molten = kit.glow(0xff7a1e, 2.5);
    const hide = kit.pbr(0x4a1712, 0.82, 0.05);
    const bottom = -(grip + 0.17);
    group.add(rod(0.032, 0.029, bottom, 0.08, kit.pbr(0x1a1412, 0.86, 0.05, 0, 0, 'wood')));
    group.add(wrap(0.0305, bottom + 0.02, 0.055, 20, hide));
    for (const y of [bottom + 0.012, -grip * 0.5, 0.062]) group.add(ring(0.037, 0.0085, iron, y));
    // Four talons closed on a live coal
    const coal = new THREE.Mesh(new THREE.IcosahedronGeometry(0.037, 1), molten);
    coal.position.y = bottom - 0.052;
    group.add(coal);
    for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + Math.PI / 4;
        const out = (r, y) => V(Math.cos(a) * r, bottom + y, Math.sin(a) * r);
        group.add(kit.tube([out(0.026, 0.012), out(0.052, -0.016), out(0.058, -0.056), out(0.036, -0.098), out(0.008, -0.126)], (t) => 0.0145 * (1 - t * 0.72), iron, 18, 8));
    }

    const top = new THREE.Group();
    top.position.y = 0.085;
    top.scale.setScalar(size);
    // Guard: two heavy horns sweeping up toward the point, a spike under each, and a mask between them
    for (const s of [-1, 1]) {
        top.add(kit.tube([V(0, -0.004), V(s * 0.11, -0.03), V(s * 0.215, -0.018), V(s * 0.285, 0.05), V(s * 0.296, 0.14), V(s * 0.262, 0.225)], (t) => 0.041 * (1 - t * 0.9) + 0.002, iron, 34, 12));
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.12, 8), iron);
        spike.position.set(s * 0.215, -0.07, 0);
        spike.rotation.z = Math.PI - s * 0.28;
        top.add(spike);
        for (const [x, y] of [[0.1, -0.026], [0.175, -0.03]]) {
            const band = new THREE.Mesh(new THREE.TorusGeometry(0.037, 0.0065, 8, 20), ground);
            band.position.set(s * x, y, 0);
            band.rotation.y = Math.PI / 2;
            top.add(band);
        }
    }
    for (const f of [-1, 1]) {
        const mask = new THREE.Mesh(new THREE.OctahedronGeometry(0.076, 0), iron);
        mask.scale.set(0.86, 1.15, 0.44);
        mask.position.set(0, 0.012, f * 0.022);
        top.add(mask);
        for (const s of [-1, 1]) {
            const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0105, 10, 8), molten);
            eye.scale.set(1.7, 0.62, 0.7);
            eye.rotation.z = s * 0.5;
            eye.position.set(s * 0.021, 0.026, f * 0.047);
            top.add(eye);
        }
    }
    // The blade: narrow over the guard, swelling to the weight near its end, then cut off to a point
    const L = 1.5;
    const side = chain([0.072, 0.03, 0.092, 0.16, 0.070, 0.34, 0.076, 0.54], [0.076, 0.54, 0.083, 0.78, 0.128, 0.92, 0.140, 1.10], [0.140, 1.10, 0.150, 1.24, 0.078, 1.40, 0.0, L]);
    // Barbs that point back at the hilt: what goes in does not come out
    const barb = (t, from, n, wide, deep) => {
        const x = (t - from) / wide;
        if (x < 0 || x >= n) return 0;
        const f = x - Math.floor(x);
        return deep * Math.min(1, f / 0.1) * (1 - f) * (0.75 + 0.25 * Math.floor(x) / n);
    };
    const half = (s, t) => {
        const u = Math.abs(2 * s - 1);
        const body = 0.027 * (1 - 0.45 * t);
        const channel = 0.013 * Math.exp(-((u / 0.17) ** 4)) * (1 - clamp01((t - 0.8) / 0.08));
        return u < 0.7 ? body * (1 - 0.25 * (u / 0.7) ** 2) - channel : body * 0.75 * (1 - (u - 0.7) / 0.3);
    };
    const face = across(
        (t) => { const [x, y] = side(t); return [-x - barb(t, 0.2, 6, 0.068, 0.034), y]; },
        (t) => { const [x, y] = side(t); return [x + barb(t, 0.234, 6, 0.068, 0.034), y]; },
    );
    top.add(forge(face, half, burnt, { ns: 18, nt: 170, s0: 0.15, s1: 0.85 }));
    top.add(forge(face, half, ground, { ns: 3, nt: 170, s1: 0.15 }), forge(face, half, ground, { ns: 3, nt: 170, s0: 0.85 }));
    // What runs down the channel
    for (const f of [-1, 1]) top.add(kit.tube([0.06, 0.3, 0.55, 0.8, 1.05, 1.2].map((y, i) => V((i % 2 ? 1 : -1) * 0.0022, y, f * 0.0085)), (t) => 0.0125 * Math.min(1, t * 9, (1 - t) * 5) + 0.0015, molten, 40, 8));
    group.add(top);
    kit.shadow(group);
    coal.castShadow = false;

    const palette = firePalette(glowHex, 0xffdc8c);
    const light = new VirtualLight(glowHex, 18, 7.5, 1.7);
    light.position.set(0, 0.085 + (L + 0.42) * size, 0);
    group.add(light);
    const edge = (s) => (t) => { const [x, y] = side(t); return [s * x, y]; };
    const round = [...along(edge(-1), 20, 0.085, size, 0.3, 1), ...along(edge(1), 20, 0.085, size, 1, 0.3)];
    const fire = blaze(group, [{ at: round, tall: 0.24, intensity: 1.15, ends: [0.25, 0.25], fade: [0.5, 0.5] }], palette, { light, lightK: 18 });
    const sparks = sparksFrom(group, [V(0.1 * size, 0.8 * size), V(-0.1 * size, 1.1 * size), V(0, 1.5 * size)], palette, 14);
    return leaveTrail({
        group, bladeLen: L * size, isAxe: false, autoGrip: true, edges: 2, world: [...fire.meshes, sparks.mesh],
        tick: (dt, f) => {
            const heat = fire.tick(dt, temper(f));
            burnt.emissiveIntensity = 1.5 * (0.1 + 0.9 * heat);
            molten.color.set(0xff7a1e).multiplyScalar(0.12 + 2.4 * heat);
            sparks.tick(dt, heat);
        },
    }, { from: 0.085 + 0.45 * size, to: 0.085 + 1.47 * size, hot: 0xffc06a, body: 0xff3408, burn: 0.85, life: 0.27, gain: 1.35 });
}

// =============================================================================
// GORRUN: the Beacon. A maul whose head is a caged fire, the biggest lamp on the road.
// =============================================================================
export function buildBeaconMaul(kit, { grip = 0.5, size = 1, glowHex = 0xffa52c } = {}) {
    const group = new THREE.Group();
    const top = 0.98 * size;
    const wood = kit.pbr(0x2c2018, 0.84, 0.06, 0, 0, 'wood');
    const iron = kit.pbr(0x3a3a3e, 0.48, 0.88, 0, 0, 'steel');
    const brass = kit.pbr(0xb98a3c, 0.34, 0.92, 0, 0, 'gold');
    const thong = kit.pbr(0x4a2c18, 0.82, 0.05);
    const coal = kit.glow(0xffb040, 3.0);
    group.add(haftFor({ grip, top: top - 0.2 * size, wood, iron: brass, thong, foot: 'ball' }));

    const head = new THREE.Group();
    head.position.y = top;
    head.scale.setScalar(size);
    // Cage: six bars between two heavy collars, the fire inside
    for (const y of [-0.185, 0.185]) {
        const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.162, 0.055, 6), iron);
        collar.position.y = y;
        if (y > 0) collar.rotation.x = Math.PI;
        head.add(collar);
        head.add(ring(0.15, 0.011, brass, y * 0.86));
    }
    for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + Math.PI / 6;
        const bar = kit.tube([V(Math.cos(a) * 0.132, -0.17, Math.sin(a) * 0.132), V(Math.cos(a) * 0.158, 0, Math.sin(a) * 0.158), V(Math.cos(a) * 0.132, 0.17, Math.sin(a) * 0.132)], () => 0.014, iron, 10, 8);
        head.add(bar);
    }
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.078, 1), coal);
    core.position.y = -0.07;
    head.add(core);
    // Two striking faces, stepped and studded
    for (const s of [-1, 1]) {
        const face = new THREE.Group();
        const block = turned([[0.001, 0.0], [0.118, 0.0], [0.126, 0.02], [0.126, 0.105], [0.102, 0.125], [0.102, 0.15], [0.135, 0.17], [0.139, 0.215], [0.122, 0.235], [0.001, 0.242]], iron, 8);
        face.add(block, ring(0.128, 0.0095, brass, 0.062));
        for (let i = 0; i < 8; i++) {
            const a = (i / 8) * TAU + Math.PI / 8;
            const stud = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.04, 4), iron);
            stud.position.set(Math.cos(a) * 0.084, 0.252, Math.sin(a) * 0.084);
            face.add(stud);
        }
        const mid = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.075, 4), iron);
        mid.position.y = 0.27;
        face.add(mid);
        face.rotation.z = -s * Math.PI / 2;
        face.position.x = s * 0.105;
        head.add(face);
    }
    // Roof and finial
    head.add(turned([[0.152, 0.205], [0.142, 0.235], [0.085, 0.27], [0.038, 0.33], [0.044, 0.36], [0.022, 0.39], [0.001, 0.5]], iron, 6));
    head.add(turned([[0.04, -0.36], [0.056, -0.33], [0.048, -0.27], [0.09, -0.225], [0.12, -0.2]], iron, 18));
    group.add(head);
    kit.shadow(group);
    core.castShadow = false;

    const palette = firePalette(glowHex, 0xfff6c8);
    const flames = [];
    for (const [x, y, z, w, h] of [[0, -0.12, 0, 0.34, 0.5], [0.05, -0.1, 0.06, 0.22, 0.36], [-0.06, -0.1, -0.05, 0.22, 0.4]]) {
        const f = makeFlame({ palette, width: w * size, height: h * size, intensity: 2.5, speed: 1.5 });
        f.position.set(x * size, top + y * size, z * size);
        group.add(f);
        flames.push(f);
    }
    // Above the head rather than in it: at rest the maul lies on his shoulder, and a light there would burn out his face.
    const light = new VirtualLight(glowHex, 18, 8, 1.6);
    light.position.set(0, top + 0.62 * size, 0);
    light.priority = 1.2;
    group.add(light);
    const fire = blaze(group, [], palette, { flames, light, lightK: 18 });
    const sparks = sparksFrom(group, [V(0, top + 0.18 * size), V(0.1 * size, top, 0), V(-0.1 * size, top, 0)], palette, 12);
    return leaveTrail({
        group, bladeLen: top, isAxe: true, autoGrip: true, edges: 2, world: [sparks.mesh],
        tick: (dt, f) => { const heat = fire.tick(dt, temper(f)); core.scale.setScalar(0.4 + 0.6 * heat); coal.color.set(0xffb040).multiplyScalar(0.15 + 2.85 * heat); sparks.tick(dt, heat); },
    }, { from: top - 0.34 * size, to: top + 0.34 * size, hot: 0xffe59a, body: 0xff8418, burn: 1, life: 0.26, gain: 1.3 });
}

// =============================================================================
// KASHAR: the Goad. A slave-driver's whip, and the cord is fire.
// =============================================================================
export function buildFireWhip(kit, { length = 3.5, scale = 1, colorHex = 0xff5214, coreHex = 0xffeaa0 } = {}) {
    const group = new THREE.Group();
    const hide = kit.pbr(0x2a1610, 0.72, 0.08);
    const iron = kit.pbr(0x2c2a2c, 0.36, 0.92, 0, 0, 'steel');
    const brass = kit.pbr(0xd09a3c, 0.26, 0.94, 0, 0, 'gold');
    const hot = kit.glow(0xff8a2a, 2.4);
    group.add(rod(0.021, 0.025, -0.15, 0.15, hide, 14));
    group.add(wrap(0.0235, -0.135, 0.13, 11, kit.pbr(0x54200f, 0.78, 0.06), 0.0055));
    const pommel = turned([[0.001, -0.075], [0.02, -0.068], [0.04, -0.035], [0.035, -0.008], [0.023, 0.006]], brass, 18);
    pommel.position.y = -0.15;
    group.add(pommel);
    for (const y of [-0.142, 0.135]) group.add(ring(0.028, 0.0075, brass, y));
    // A ferrule of claws holds the root of the lash.
    const cup = turned([[0.02, 0], [0.034, 0.01], [0.04, 0.035], [0.032, 0.06], [0.021, 0.075]], iron, 16);
    cup.position.y = 0.14;
    group.add(cup);
    for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU;
        group.add(kit.tube([V(Math.cos(a) * 0.036, 0.165, Math.sin(a) * 0.036), V(Math.cos(a) * 0.046, 0.21, Math.sin(a) * 0.046), V(Math.cos(a) * 0.022, 0.262, Math.sin(a) * 0.022)], (t) => 0.0078 * (1 - t * 0.75), iron, 10, 7));
    }
    const coal = new THREE.Mesh(new THREE.SphereGeometry(0.023, 12, 10), hot);
    coal.position.y = 0.212;
    group.add(coal);
    kit.shadow(group);
    const anchor = new THREE.Object3D();
    anchor.position.y = 0.2;
    group.add(anchor);

    const lash = new FireWhip({ length, scale, colorHex, coreHex });
    return {
        group, bladeLen: 0.3, isAxe: false, oneHand: true, anchor, lash, world: [lash.world], stance: new WhipHand(lash),
        tick: (dt, f) => {
            lash.heatWant = (f.state === 'DEAD' ? 0 : f.state === 'KNOCKDOWN' ? 0.5 : lash.rope.path ? 1 : 0.7) * (f.enraged ? 1.28 : 1);
            hangFrom(anchor, lash, dt, f);
        },
    };
}

// =============================================================================
// KORVATH: the Kingbreaker. An iron ball on a chain, banded with the gold of the crowns it has taken.
// =============================================================================
export function buildChainFlail(kit, { grip = 0.5, size = 1, scale = 1, length = 0.95 } = {}) {
    const group = new THREE.Group();
    const top = 0.5 * size;
    const wood = kit.pbr(0x31201a, 0.82, 0.06, 0, 0, 'wood');
    const iron = kit.pbr(0x46464c, 0.4, 0.92, 0, 0, 'steel');
    const gold = kit.pbr(0xf0bc48, 0.22, 0.95, 0, 0, 'gold');
    const thong = kit.pbr(0x501418, 0.8, 0.05);
    group.add(haftFor({ grip, top, r: 0.033, wood, iron: gold, thong, foot: 'cone' }));
    const cap = turned([[0.036, -0.2], [0.048, -0.19], [0.044, -0.1], [0.05, -0.02], [0.06, 0.0], [0.05, 0.03], [0.02, 0.05], [0.001, 0.055]], iron);
    cap.position.y = top;
    group.add(cap, ring(0.05, 0.01, gold, top - 0.12), ring(0.058, 0.009, gold, top));
    const eye = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.0115, 10, 20), iron);
    eye.position.y = top + 0.078;
    group.add(eye);
    kit.shadow(group);
    const anchor = new THREE.Object3D();
    anchor.position.y = top + 0.1;
    group.add(anchor);

    const ball = new THREE.Group();
    const R = 0.175 * size;
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(R, 3), iron);
    ball.add(body);
    for (const [x, z] of [[0, 0], [Math.PI / 2, 0], [Math.PI / 2, Math.PI / 2]]) {
        const band = new THREE.Mesh(new THREE.TorusGeometry(R * 1.005, 0.0135 * size, 8, 36), gold);
        band.rotation.set(x, z, 0);
        ball.add(band);
    }
    // Spikes at the corners of a cube and the middles of its faces: fourteen, evenly spread
    const dirs = [];
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) dirs.push(V(x, y, z).normalize());
    for (const a of ['x', 'y', 'z']) for (const s of [-1, 1]) { const d = V(0, 0, 0); d[a] = s; if (!(a === 'y' && s > 0)) dirs.push(d); }
    for (const d of dirs) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.036 * size, 0.135 * size, 10), iron);
        spike.position.copy(d).multiplyScalar(R + 0.052 * size);
        spike.quaternion.setFromUnitVectors(V(0, 1, 0), d);
        ball.add(spike);
        const boss = new THREE.Mesh(new THREE.TorusGeometry(0.034 * size, 0.008 * size, 6, 14), gold);
        boss.position.copy(d).multiplyScalar(R * 1.01);
        boss.quaternion.setFromUnitVectors(V(0, 0, 1), d);
        ball.add(boss);
    }
    const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.036 * size, 0.012 * size, 8, 18), iron);
    shackle.position.y = R + 0.035 * size;
    ball.add(shackle);
    kit.shadow(ball);
    const lash = new ChainHead({ head: ball, length, radius: R, material: iron, scale });
    return {
        group, bladeLen: top, isAxe: true, autoGrip: true, anchor, lash, world: [lash.world],
        tick: (dt, f) => hangFrom(anchor, lash, dt, f),
    };
}

/** Where the lash hangs from now, what ground is under it and whose legs are in its way. */
function hangFrom(anchor, lash, dt, f) {
    anchor.updateWorldMatrix(true, false);
    _anchor.setFromMatrixPosition(anchor.matrixWorld);
    const rope = lash.rope;
    const big = f.gearScale || 1;
    rope.floorY = f.floorY || 0;
    rope.body.x = f.pos.x;
    rope.body.z = f.pos.z;
    const standing = f.state !== 'DEAD' && f.state !== 'KNOCKDOWN' && f.state !== 'GET_UP';
    rope.body.r = standing ? 0.27 * big : 0;
    rope.body.top = f.pos.y + 1.35 * big;
    lash.update(dt, _anchor);
}
