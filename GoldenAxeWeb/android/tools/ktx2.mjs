/**
 * A picture made ready for a phone's graphics chip: packed (see etc2.mjs), with every smaller size made beforehand,
 * in a KTX2 file. A 1024 x 1024 picture takes 5.6 MB of graphics memory out of a JPEG, and 0.7 MB out of one of these.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import sharp from 'sharp';
import { pack } from './etc2.mjs';

const ME = fileURLToPath(import.meta.url);
const KEPT = path.join(path.dirname(ME), '..', '.cache', 'textures');
const VERSION = 1;                                  // change it when the same settings give another picture

// Vulkan's numbers for ETC2: [linear, sRGB]
const VK = { rgb: [147, 148], rgba: [151, 152] };

const TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
    const c = i / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const toSrgb = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** The next smaller size: light is averaged as light, see-through pixels count for less, and normals stay of length one. */
function halve({ data, w, h }, kind) {
    const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1);
    const out = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            let r = 0, g = 0, b = 0, a = 0, sum = 0;
            for (let k = 0; k < 4; k++) {
                const i = (Math.min(h - 1, y * 2 + (k >> 1)) * w + Math.min(w - 1, x * 2 + (k & 1))) * 4;
                const al = data[i + 3] / 255 + 1e-4;
                a += data[i + 3];
                sum += al;
                if (kind === 'color') { r += TO_LINEAR[data[i]] * al; g += TO_LINEAR[data[i + 1]] * al; b += TO_LINEAR[data[i + 2]] * al; }
                else { r += data[i] * al; g += data[i + 1] * al; b += data[i + 2] * al; }
            }
            r /= sum; g /= sum; b /= sum;
            if (kind === 'color') { r = toSrgb(r); g = toSrgb(g); b = toSrgb(b); }
            if (kind === 'normal') {
                const nx = r / 127.5 - 1, ny = g / 127.5 - 1, nz = b / 127.5 - 1;
                const l = Math.hypot(nx, ny, nz) || 1;
                r = (nx / l + 1) * 127.5; g = (ny / l + 1) * 127.5; b = (nz / l + 1) * 127.5;
            }
            const o = (y * W + x) * 4;
            out[o] = Math.round(r); out[o + 1] = Math.round(g); out[o + 2] = Math.round(b); out[o + 3] = Math.round(a / 4);
        }
    }
    return { data: out, w: W, h: H };
}

const CUT = 0.45 * 255;             // the game leaves out what is more see-through than this
const covered = ({ data }, k = 1) => {
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] * k >= CUT) n++;
    return n / (data.length / 4);
};
/** Leaves thin out in the smaller sizes, until a far tree is bare. Give each size as much leaf as the first has. */
function keepCover(level, want) {
    let lo = 0.5, hi = 4;
    for (let i = 0; i < 12; i++) {
        const k = (lo + hi) / 2;
        if (covered(level, k) < want) lo = k; else hi = k;
    }
    for (let i = 3; i < level.data.length; i += 4) level.data[i] = Math.min(255, Math.round(level.data[i] * hi));
}

async function make({ source, kind, size, alpha, flip }) {
    let img = sharp(source).resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true });
    if (flip) img = img.flip();
    const { data, info } = await img.toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const levels = [{ data, w: info.width, h: info.height }];
    while (levels.at(-1).w > 1 || levels.at(-1).h > 1) levels.push(halve(levels.at(-1), kind));
    if (alpha) {
        const want = covered(levels[0]);
        for (const l of levels.slice(1)) if (l.w >= 8) keepCover(l, want);
    }
    return container(levels.map((l) => pack(l.data, l.w, l.h, kind, alpha)), levels[0], VK[alpha ? 'rgba' : 'rgb'][kind === 'color' ? 1 : 0], alpha);
}

/** KTX2, as the Khronos specification lays it out: heading, list of sizes, description of the format, pictures. */
function container(blocks, { w, h }, vkFormat, alpha) {
    const n = blocks.length;
    const parts = alpha ? 2 : 1, listAt = 80, dfdAt = listAt + n * 24, dfdLen = 4 + 24 + 16 * parts;
    let at = Math.ceil((dfdAt + dfdLen) / 16) * 16;
    const places = [];
    for (let i = n - 1; i >= 0; i--) { places[i] = at; at += blocks[i].length; }      // the smallest comes first
    const f = Buffer.alloc(at);
    f.set([0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A]);
    [vkFormat, 1, w, h, 0, 0, 1, n, 0, dfdAt, dfdLen, 0, 0].forEach((v, i) => f.writeUInt32LE(v, 12 + i * 4));
    blocks.forEach((b, i) => {
        f.writeBigUInt64LE(BigInt(places[i]), listAt + i * 24);
        f.writeBigUInt64LE(BigInt(b.length), listAt + i * 24 + 8);
        f.writeBigUInt64LE(BigInt(b.length), listAt + i * 24 + 16);
        f.set(b, places[i]);
    });
    const srgb = vkFormat % 2 === 0;
    f.writeUInt32LE(dfdLen, dfdAt);
    f.writeUInt32LE(2 | (24 + 16 * parts) << 16, dfdAt + 8);
    f.set([161, 1, srgb ? 2 : 1, 0, 3, 3, 0, 0, 8 * parts], dfdAt + 12);
    // the pieces of a block: its alpha first, if it has any, then its colour
    (alpha ? [[0, 15], [64, 2]] : [[0, 2]]).forEach(([bit, channel], i) => {
        const s = dfdAt + 28 + i * 16;
        f.writeUInt16LE(bit, s);
        f.set([63, channel], s + 2);
        f.writeUInt32LE(0xFFFFFFFF, s + 12);
    });
    return f;
}

// ---- Several at a time -------------------------------------------------------------------------------------------
if (!isMainThread) {
    parentPort.on('message', async (job) => {
        try { parentPort.postMessage({ file: await make(job) }); } catch (err) { parentPort.postMessage({ err: String(err?.stack || err) }); }
    });
}
const idle = [], waiting = [];
let hands = 0;
function work(job) {
    return new Promise((done, fail) => {
        waiting.push({ job, done, fail });
        next();
    });
}
function next() {
    if (!waiting.length) return;
    let w = idle.pop();
    if (!w) {
        if (hands >= Math.max(1, os.availableParallelism() - 2)) return;
        hands++;
        w = new Worker(ME);
    }
    const { job, done, fail } = waiting.shift();
    w.ref();
    w.once('message', ({ file, err }) => {
        if (err) fail(new Error(err)); else done(Buffer.from(file));
        w.unref();
        idle.push(w);
        next();
    });
    w.postMessage(job);
}

/**
 * @param {Uint8Array} source a JPEG, PNG or WebP file
 * @param {object} how
 * @param {'color'|'normal'|'data'} how.kind
 * @param {number} how.size the longest side it may have
 * @param {boolean} [how.alpha] keep how see-through it is
 * @param {boolean} [how.flip] upside down, for what the game loads with flipY
 * @returns {Promise<Buffer>} a KTX2 file, made once and kept
 */
export async function toKtx2(source, { kind, size, alpha = false, flip = false }) {
    const key = createHash('sha1').update(source).update(JSON.stringify([VERSION, kind, size, alpha, flip])).digest('hex');
    const kept = path.join(KEPT, `${key}.ktx2`);
    if (existsSync(kept)) return readFile(kept);
    const file = await work({ source: Uint8Array.from(source), kind, size, alpha, flip });
    await mkdir(KEPT, { recursive: true });
    await writeFile(`${kept}.${process.pid}`, file);
    await rename(`${kept}.${process.pid}`, kept);
    return file;
}
