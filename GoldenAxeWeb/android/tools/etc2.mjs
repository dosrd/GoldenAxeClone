/**
 * ETC2, the packed picture format that every phone with OpenGL ES 3 (and so WebGL 2) can read without unpacking.
 * Four by four pixels go into 8 bytes, or 16 with see-through ones: an eighth or a quarter of what they take otherwise.
 *
 * This packs a block in the ways that matter for painted surfaces: two halves with a colour each and a shared set of
 * steps of light (as in ETC1), or one even slope of colour across the block ("planar", for skies and smooth skin).
 * The layout of the bits is from the Khronos Data Format Specification, chapters 21 and 22.
 */

const STEPS = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]];
const ALPHA = [
    [-3, -6, -9, -15, 2, 5, 8, 14], [-3, -7, -10, -13, 2, 6, 9, 12], [-2, -5, -8, -13, 1, 4, 7, 12], [-2, -4, -6, -13, 1, 3, 5, 12],
    [-3, -6, -8, -12, 2, 5, 7, 11], [-3, -7, -9, -11, 2, 6, 8, 10], [-4, -7, -8, -11, 3, 6, 7, 10], [-3, -5, -8, -11, 2, 4, 7, 10],
    [-2, -6, -8, -10, 1, 5, 7, 9], [-2, -5, -8, -10, 1, 4, 7, 9], [-2, -4, -8, -10, 1, 3, 7, 9], [-2, -5, -7, -10, 1, 4, 6, 9],
    [-3, -4, -7, -10, 2, 3, 6, 9], [-1, -2, -3, -10, 0, 1, 2, 9], [-4, -6, -8, -9, 3, 5, 7, 8], [-3, -5, -7, -9, 2, 4, 6, 8],
];
// How much an error in each colour is seen. For normals and other data all count the same.
const SEEN = { color: [0.9, 1.5, 0.6], data: [1, 1, 1], normal: [1, 1, 1] };

const clamp8 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
const up4 = (c) => (c << 4) | c;
const up5 = (c) => (c << 3) | (c >> 2);
const up6 = (c) => (c << 2) | (c >> 4);
const up7 = (c) => (c << 1) | (c >> 6);

// The pixels of each half, in the order the bits go in: down the columns. [flip][half] -> eight places
const HALVES = [[[], []], [[], []]];
for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
    HALVES[0][x >> 1].push(x * 4 + y);
    HALVES[1][y >> 1].push(x * 4 + y);
}

const half = { err: 0, table: 0, picks: new Uint8Array(8) };
/** The best set of steps for a half whose colour is r, g, b. Gives up once it is worse than `least`. */
function light(px, places, r, g, b, W, least, out) {
    out.err = least;
    out.table = -1;
    const picks = light.picks;
    for (let t = 0; t < 8; t++) {
        const [s, l] = STEPS[t];
        let err = 0;
        for (let i = 0; i < 8 && err < out.err; i++) {
            const p = places[i] * 4;
            let best = Infinity, pick = 0;
            for (let k = 0; k < 4; k++) {
                const m = k === 0 ? s : k === 1 ? l : k === 2 ? -s : -l;
                const dr = clamp8(r + m) - px[p], dg = clamp8(g + m) - px[p + 1], db = clamp8(b + m) - px[p + 2];
                const e = dr * dr * W[0] + dg * dg * W[1] + db * db * W[2];
                if (e < best) { best = e; pick = k; }
            }
            err += best;
            picks[i] = pick;
        }
        if (err < out.err) {
            out.err = err;
            out.table = t;
            out.picks.set(picks);
        }
    }
    return out;
}
light.picks = new Uint8Array(8);

function mean(px, places) {
    let r = 0, g = 0, b = 0;
    for (const p of places) { r += px[p * 4]; g += px[p * 4 + 1]; b += px[p * 4 + 2]; }
    return [r / 8, g / 8, b / 8];
}

/** One step lighter or darker all round, and one step in each colour: where the rounding may have gone the wrong way. */
const NEAR = [[0, 0, 0], [1, 1, 1], [-1, -1, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

function bestHalf(px, places, bits, W) {
    const top = (1 << bits) - 1;
    const up = bits === 5 ? up5 : up4;
    const [r, g, b] = mean(px, places).map((v) => Math.round(v * top / 255));
    const best = { err: Infinity, c: null, table: 0, picks: new Uint8Array(8) };
    for (const [x, y, z] of NEAR) {
        const c = [r + x, g + y, b + z];
        if (c.some((v) => v < 0 || v > top)) continue;
        light(px, places, up(c[0]), up(c[1]), up(c[2]), W, best.err, half);
        if (half.table < 0) continue;
        best.err = half.err;
        best.c = c;
        best.table = half.table;
        best.picks.set(half.picks);
    }
    return best;
}

/** An even slope over the block, by least squares. @returns the error, and the corners O, H (right) and V (below) */
function plane(px, W) {
    const O = [], H = [], V = [];
    let err = 0;
    for (let c = 0; c < 3; c++) {
        let sum = 0, sx = 0, sy = 0;
        for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
            const v = px[(x * 4 + y) * 4 + c];
            sum += v; sx += v * (x - 1.5); sy += v * (y - 1.5);
        }
        const gx = sx / 20, gy = sy / 20, o = sum / 16 - 1.5 * (gx + gy);
        const bits = c === 1 ? 7 : 6, top = (1 << bits) - 1, up = c === 1 ? up7 : up6;
        const q = (v) => Math.max(0, Math.min(top, Math.round(v * top / 255)));
        O[c] = q(o); H[c] = q(o + 4 * gx); V[c] = q(o + 4 * gy);
        const a = up(O[c]), h = up(H[c]), w = up(V[c]);
        for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
            const d = clamp8((x * (h - a) + y * (w - a) + 4 * a + 2) >> 2) - px[(x * 4 + y) * 4 + c];
            err += d * d * W[c];
        }
    }
    return { err, O, H, V };
}

const signed3 = (v) => (v & 4 ? v - 8 : v);

/** Sixteen pixels, down the columns, RGBA. Eight bytes go to `out` at `at`. */
export function packColour(px, out, at, W = SEEN.color) {
    let best = null;
    for (let flip = 0; flip < 2; flip++) {
        const [A, B] = HALVES[flip];
        const a5 = bestHalf(px, A, 5, W), b5 = bestHalf(px, B, 5, W);
        // Five bits for a colour, where the second is no more than a little way from the first; or four bits for each.
        const near = a5.c.every((v, i) => b5.c[i] - v >= -4 && b5.c[i] - v <= 3);
        if (near && (!best || a5.err + b5.err < best.err)) best = { err: a5.err + b5.err, flip, diff: 1, a: a5, b: b5 };
        if (!near) {
            const a4 = bestHalf(px, A, 4, W), b4 = bestHalf(px, B, 4, W);
            if (!best || a4.err + b4.err < best.err) best = { err: a4.err + b4.err, flip, diff: 0, a: a4, b: b4 };
        }
    }
    const slope = plane(px, W);
    if (slope.err < best.err) {
        writePlane(slope, out, at);
        return slope.err;
    }
    const { a, b, flip, diff } = best;
    for (let c = 0; c < 3; c++) out[at + c] = diff ? (a.c[c] << 3) | ((b.c[c] - a.c[c]) & 7) : (a.c[c] << 4) | b.c[c];
    out[at + 3] = (a.table << 5) | (b.table << 2) | (diff << 1) | flip;
    let hi = 0, lo = 0;
    [a, b].forEach((h, n) => HALVES[flip][n].forEach((p, i) => {
        hi |= (h.picks[i] >> 1) << p;
        lo |= (h.picks[i] & 1) << p;
    }));
    out[at + 4] = hi >> 8; out[at + 5] = hi & 255; out[at + 6] = lo >> 8; out[at + 7] = lo & 255;
    return best.err;
}

/** A slope is marked by a blue that could not be one; red and green must not look like that. */
function writePlane({ O, H, V }, out, at) {
    let b0 = (O[0] << 1) | (O[1] >> 6);
    let b1 = ((O[1] & 63) << 1) | (O[2] >> 5);
    const fits = (b) => { const s = (b >> 3) + signed3(b & 7); return s >= 0 && s <= 31; };
    if (!fits(b0)) b0 |= 128;
    if (!fits(b1)) b1 |= 128;
    const base = ((O[2] >> 3) & 3) << 3 | ((O[2] >> 1) & 3);
    let b2 = base;
    for (let k = 0; k < 16; k++) {
        b2 = base | (k >> 1) << 5 | (k & 1) << 2;
        if (!fits(b2)) break;
    }
    out[at] = b0; out[at + 1] = b1; out[at + 2] = b2;
    out[at + 3] = (O[2] & 1) << 7 | (H[0] >> 1) << 2 | 2 | (H[0] & 1);
    out[at + 4] = H[1] << 1 | H[2] >> 5;
    out[at + 5] = (H[2] & 31) << 3 | V[0] >> 3;
    out[at + 6] = (V[0] & 7) << 5 | V[1] >> 2;
    out[at + 7] = (V[1] & 3) << 6 | V[2];
}

/** The same sixteen pixels' alpha, in eight bytes of its own. */
export function packAlpha(px, out, at) {
    let lo = 255, hi = 0;
    for (let i = 0; i < 16; i++) { const a = px[i * 4 + 3]; if (a < lo) lo = a; if (a > hi) hi = a; }
    const picks = new Uint8Array(16);
    let best = { err: Infinity, base: lo, mul: 1, table: 13, picks: new Uint8Array(16) };
    if (lo === hi) {
        // all alike: the one table with a step of nought in it
        best = { err: 0, base: lo, mul: 1, table: 13, picks: new Uint8Array(16).fill(4) };
    } else {
        for (let t = 0; t < 16 && best.err > 0; t++) {
            const T = ALPHA[t];
            const span = T[7] - T[3];
            const m0 = Math.round((hi - lo) / span);
            for (let mul = Math.max(1, m0 - 1); mul <= Math.min(15, m0 + 1); mul++) {
                const b0 = Math.round((lo + hi) / 2 - mul * (T[7] + T[3]) / 2);
                for (let base = Math.max(0, b0 - 2); base <= Math.min(255, b0 + 2); base++) {
                    let err = 0;
                    for (let i = 0; i < 16 && err < best.err; i++) {
                        const a = px[i * 4 + 3];
                        let least = Infinity;
                        for (let k = 0; k < 8; k++) {
                            const d = clamp8(base + T[k] * mul) - a;
                            if (d * d < least) { least = d * d; picks[i] = k; }
                        }
                        err += least;
                    }
                    if (err < best.err) best = { err, base, mul, table: t, picks: picks.slice() };
                }
            }
        }
    }
    out[at] = best.base;
    out[at + 1] = best.mul << 4 | best.table;
    let bits = 0n;
    for (let i = 0; i < 16; i++) bits = bits << 3n | BigInt(best.picks[i]);
    for (let i = 0; i < 6; i++) out[at + 2 + i] = Number(bits >> BigInt(40 - i * 8) & 255n);
}

/**
 * A whole picture.
 * @param {Uint8Array} data RGBA, row after row
 * @param {'color'|'normal'|'data'} kind
 * @param {boolean} alpha whether how see-through it is has to be kept
 */
export function pack(data, w, h, kind, alpha) {
    const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4), size = alpha ? 16 : 8;
    const out = new Uint8Array(bw * bh * size);
    const px = new Uint8Array(64);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
        for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
            const from = (Math.min(h - 1, by * 4 + y) * w + Math.min(w - 1, bx * 4 + x)) * 4, to = (x * 4 + y) * 4;
            px[to] = data[from]; px[to + 1] = data[from + 1]; px[to + 2] = data[from + 2]; px[to + 3] = data[from + 3];
        }
        const at = (by * bw + bx) * size;
        if (alpha) packAlpha(px, out, at);
        packColour(px, out, at + (alpha ? 8 : 0), SEEN[kind]);
    }
    return out;
}
