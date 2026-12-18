/**
 * The phone's own copy of the game's assets, in .cache/assets: fewer triangles, packed pictures, and only what the
 * game loads. The originals in ../assets are never touched. Run it again after changing a model or a picture; what
 * has not changed is taken from the last time.
 *
 *   node tools/build-assets.mjs [--only=Kael_Meshy]
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP, KHRTextureBasisu } from '@gltf-transform/extensions';
import { compactPrimitive, dedup, getTextureColorSpace, listTextureSlots, prune, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { toKtx2 } from './ktx2.mjs';

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAME = path.join(HERE, '..', '..');
const FROM = path.join(GAME, 'assets');
export const OUT = path.join(HERE, '..', '.cache', 'assets');
const VERSION = 2;                        // change it when the same model should come out otherwise

// ---- How much of each is kept -----------------------------------------------------------------------------------
/**
 * Characters: the most triangles, and the longest side of the colour picture. `paint` marks those whose colours the
 * game changes while it runs (characterForge, warlords, villagers): it has to be able to draw on their pictures, so
 * those stay ordinary pictures, and only smaller.
 */
const PEOPLE = {
    // The heroes are seen up close on the title screen and in the vigil.
    Kael_Meshy: { tris: 16000, size: 2048 },
    'Eve_By_J.Gonzales': { tris: 15000, size: 1024, paint: true },
    Paladin_WProp_J_Nordstrom: { tris: 15000, size: 1024, paint: true },
    Kachujin_G_Rosales: { tris: 13000, size: 1024, paint: true },
    Jael_Meshy: { tris: 14300, size: 2048 },
    // Bosses, one at a time
    Warlord: { tris: 25000, size: 1024, paint: true },
    Malchor_Meshy: { tris: 18000, size: 1024, paint: true },
    Hadrak_Meshy: { tris: 13000, size: 2048 },
    Veshra_Meshy: { tris: 12000, size: 1024 },
    // The people who are set free
    Timmy: { tris: 5200, size: 512, paint: true },
    Claire: { tris: 5200, size: 512, paint: true },
    Amy: { tris: 5200, size: 512, paint: true },
    Remy: { tris: 5200, size: 512, paint: true },
    Elizabeth: { tris: 5200, size: 512, paint: true },
    Alex: { tris: 5200, size: 512, paint: true },
    Stork: { tris: 600, size: 512 },
};
const ANYBODY = { tris: 6500, size: 1024 };       // the Horde, their dogs and horses: many at once

/** Scenery, near and far. Leaves cannot be joined up into fewer, so there some are left out and the rest grow. */
const SCENERY = { near: 1500, far: 350, size: 1024 };
const LEAVES = { near: 3600, far: 1300, size: 1024 };
const IS_LEAVES = /^(shrub|grass|quiver_tree|wild_rooibos)/;

const SURFACE = { diff: ['color', 1024], nor: ['normal', 1024], arm: ['data', 512] };
// -----------------------------------------------------------------------------------------------------------------

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);

const trisOf = (doc) => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())
    .reduce((n, p) => n + (p.getIndices() || p.getAttribute('POSITION')).getCount() / 3, 0);

/** Every file under assets/ that the code names in full. */
async function named() {
    const files = [path.join(GAME, 'index.html'), path.join(GAME, 'style.css')];
    for (const dir of ['src', 'src/render']) for (const f of await readdir(path.join(GAME, dir))) if (f.endsWith('.js')) files.push(path.join(GAME, dir, f));
    const found = new Set();
    for (const f of files) for (const [, name] of (await readFile(f, 'utf8')).matchAll(/['"`]assets\/([\w./-]+\.\w+)['"`]/g)) found.add(name);
    return found;
}

/** Sets of texture coordinates no picture uses: some models carry seven. */
function dropSpareUvs(doc) {
    for (const mat of doc.getRoot().listMaterials()) {
        for (const info of [mat.getBaseColorTextureInfo(), mat.getNormalTextureInfo(), mat.getMetallicRoughnessTextureInfo(), mat.getOcclusionTextureInfo(), mat.getEmissiveTextureInfo()]) {
            if (info && info.getTexCoord() > 0) return;          // one of them is used after all: leave them be
        }
    }
    for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
        for (const name of p.listSemantics()) if (/^TEXCOORD_[1-9]/.test(name)) p.setAttribute(name, null);
    }
}

/** Fewer triangles, keeping the outline, the folds and the seams of the picture as well as may be. */
async function simplify(doc, most, error = 0.05) {
    const before = trisOf(doc);
    if (before <= most * 1.05) return;
    await doc.transform(weld());
    const share = most / before;
    for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
        const index = Uint32Array.from(p.getIndices().getArray());
        const pos = p.getAttribute('POSITION'), nor = p.getAttribute('NORMAL'), uv = p.getAttribute('TEXCOORD_0');
        const n = pos.getCount(), want = Math.max(36, Math.floor(index.length * share / 3) * 3);
        if (index.length <= want) continue;
        const points = new Float32Array(n * 3), extra = new Float32Array(n * 5), v = [];
        for (let i = 0; i < n; i++) {
            points.set(pos.getElement(i, v), i * 3);
            if (nor) extra.set(nor.getElement(i, v).slice(0, 3), i * 5);
            if (uv) extra.set(uv.getElement(i, v).slice(0, 2), i * 5 + 3);
        }
        const [less] = MeshoptSimplifier.simplifyWithAttributes(index, points, 3, extra, 5, [0.5, 0.5, 0.5, 1, 1], null, want, error, []);
        p.setIndices(doc.createAccessor().setType('SCALAR').setBuffer(doc.getRoot().listBuffers()[0]).setArray(n > 65535 ? less : Uint16Array.from(less)));
        compactPrimitive(p);
    }
}

/** Leave out whole leaves, evenly over the plant, and let the others grow to cover for them. */
function thin(doc, most) {
    const share = most / trisOf(doc);
    if (share >= 0.95) return;
    for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
        const index = Array.from(p.getIndices().getArray());
        const pos = p.getAttribute('POSITION');
        const n = pos.getCount(), v = [];
        // Which corners belong to one leaf: those joined by triangles, or standing in the same place.
        const up = Int32Array.from({ length: n }, (_, i) => i);
        const root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
        const join = (a, b) => { up[root(a)] = root(b); };
        const at = new Map();
        for (let i = 0; i < n; i++) {
            const key = pos.getElement(i, v).map((x) => Math.round(x * 1e4)).join();
            if (at.has(key)) join(i, at.get(key)); else at.set(key, i);
        }
        for (let i = 0; i < index.length; i += 3) { join(index[i], index[i + 1]); join(index[i], index[i + 2]); }
        const leaves = new Map();
        for (let i = 0; i < index.length; i += 3) {
            const r = root(index[i]);
            if (!leaves.has(r)) leaves.set(r, []);
            leaves.get(r).push(index[i], index[i + 1], index[i + 2]);
        }
        if (leaves.size < 12) continue;                        // a trunk, not leaves
        const list = [...leaves.values()].sort((a, b) => b.length - a.length);
        const total = index.length, kept = [];
        let due = 0, size = 0;
        // Walk through them from the largest to the smallest and keep each time enough have gone by.
        for (const leaf of list) {
            due += leaf.length * share;
            if (size + leaf.length / 2 <= due) { kept.push(leaf); size += leaf.length; }
        }
        const grow = Math.min(1.7, Math.sqrt(total / Math.max(1, size)));
        const moved = pos.getArray().slice();
        for (const leaf of kept) {
            const corners = [...new Set(leaf)];
            const mid = [0, 0, 0];
            for (const i of corners) pos.getElement(i, v).forEach((x, k) => { mid[k] += x / corners.length; });
            for (const i of corners) for (let k = 0; k < 3; k++) moved[i * 3 + k] = mid[k] + (moved[i * 3 + k] - mid[k]) * grow;
        }
        p.setAttribute('POSITION', pos.clone().setArray(moved));
        p.setIndices(p.getIndices().clone().setArray(n > 65535 ? Uint32Array.from(kept.flat()) : Uint16Array.from(kept.flat())));
        compactPrimitive(p);
    }
}

async function pictures(doc, { size, paint = false }) {
    const root = doc.getRoot();
    let packed = false, plain = false;
    await Promise.all(root.listTextures().map(async (tex) => {
        const slots = listTextureSlots(tex);
        const normal = slots.includes('normalTexture');
        const colour = getTextureColorSpace(tex) === 'srgb';
        const alpha = colour && root.listMaterials().some((m) => m.getAlphaMode() !== 'OPAQUE' && m.getBaseColorTexture() === tex);
        const most = colour ? size : normal ? Math.min(1024, size) : 512;
        if (paint && slots.includes('baseColorTexture')) {
            plain = true;
            tex.setImage(await sharp(tex.getImage()).resize({ width: most, height: most, fit: 'inside', withoutEnlargement: true }).webp({ quality: 90, smartSubsample: true }).toBuffer());
            tex.setMimeType('image/webp');
        } else {
            packed = true;
            tex.setImage(await toKtx2(tex.getImage(), { kind: normal ? 'normal' : colour ? 'color' : 'data', size: most, alpha }));
            tex.setMimeType('image/ktx2');
        }
        tex.setURI('');
    }));
    for (const e of root.listExtensionsUsed()) if (e.extensionName === 'EXT_texture_webp') e.dispose();
    if (plain) doc.createExtension(EXTTextureWebP).setRequired(true);
    // Three.js hands whatever comes under this name to the loader it was given: ours (mobile/ktx2Loader.js).
    if (packed) doc.createExtension(KHRTextureBasisu).setRequired(true);
}

const tidy = (doc) => doc.transform(dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE] }),
    prune({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.BUFFER, PropertyType.TEXTURE], keepAttributes: true, keepLeaves: true, keepSolidTextures: true }));

const report = [];
/** Make `to` out of `files`, unless they and the recipe are the same as the last time. */
async function once(to, files, recipe, make) {
    const name = path.relative(OUT, to);
    if (only && !name.includes(only)) return;
    const hash = createHash('sha1').update(JSON.stringify([VERSION, recipe]));
    for (const f of files) hash.update(await readFile(f));
    const stamp = hash.digest('hex'), note = path.join(OUT, '..', 'stamps', `${name.replace(/\//g, '_')}.json`);
    const last = existsSync(note) && existsSync(to) ? JSON.parse(await readFile(note, 'utf8')) : null;
    if (last?.stamp === stamp) { report.push(last); return; }
    await mkdir(path.dirname(to), { recursive: true });
    await mkdir(path.dirname(note), { recursive: true });
    const extra = await make() || {};
    const line = { stamp, name, from: (await stat(files[0])).size, to: (await stat(to)).size, ...extra };
    await writeFile(note, JSON.stringify(line));
    report.push(line);
    console.log(`${name}  ${(line.from / 1e6).toFixed(1)} -> ${(line.to / 1e6).toFixed(1)} MB${extra.tris ? `  ${extra.tris[0]} -> ${extra.tris[1]} triangles` : ''}`);
}

async function person(file) {
    const from = path.join(FROM, file), to = path.join(OUT, file);
    const how = { ...ANYBODY, ...PEOPLE[path.basename(file, '.glb')] };
    await once(to, [from], how, async () => {
        const doc = await io.read(from);
        const before = trisOf(doc);
        dropSpareUvs(doc);
        await simplify(doc, how.tris);
        await pictures(doc, how);
        await tidy(doc);
        await writeFile(to, await io.writeBinary(doc));
        return { tris: [before, trisOf(doc)] };
    });
}

async function scenery(id) {
    const from = path.join(FROM, 'env/models', `${id}.glb`), fromLod = path.join(FROM, 'env/models/lod', `${id}.glb`);
    const leaves = IS_LEAVES.test(id), how = leaves ? LEAVES : SCENERY;
    const cut = async (doc, most, error) => {
        if (leaves) thin(doc, most);
        await simplify(doc, leaves ? most * 1.15 : most, error);
    };
    await once(path.join(OUT, 'env/models', `${id}.glb`), [from], how, async () => {
        const doc = await io.read(from);
        const before = trisOf(doc);
        await cut(doc, how.near);
        await pictures(doc, how);
        await tidy(doc);
        await writeFile(path.join(OUT, 'env/models', `${id}.glb`), await io.writeBinary(doc));
        return { tris: [before, trisOf(doc)] };
    });
    await once(path.join(OUT, 'env/models/lod', `${id}.glb`), [fromLod], how, async () => {
        const doc = await io.read(fromLod);
        const before = trisOf(doc);
        await cut(doc, how.far, 0.25);
        await tidy(doc);
        await writeFile(path.join(OUT, 'env/models/lod', `${id}.glb`), await io.writeBinary(doc));
        return { tris: [before, trisOf(doc)] };
    });
}

async function copy(rel, files) {
    for (const f of files) await cp(path.join(FROM, rel, f), path.join(OUT, rel, f), { recursive: true });
}

// ---- Everything -------------------------------------------------------------------------------------------------
await MeshoptSimplifier.ready;
await MeshoptDecoder.ready;
if (!only) for (const dir of ['anims', 'audio', 'fonts', 'vigil', 'voices']) await rm(path.join(OUT, dir), { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

const names = await named();
const models = [...names].filter((f) => /^models\/.+\.glb$/.test(f)).sort();
for (const f of models) await person(f);
for (const f of await readdir(path.join(FROM, 'env/models'))) if (f.endsWith('.glb')) await scenery(path.basename(f, '.glb'));
await Promise.all((await readdir(path.join(FROM, 'env/tex'))).filter((d) => !d.startsWith('.')).flatMap((id) => Object.entries(SURFACE).map(([kind, [what, size]]) => {
    const from = path.join(FROM, 'env/tex', id, `${kind}.jpg`), to = path.join(OUT, 'env/tex', id, `${kind}.ktx2`);
    return once(to, [from], [what, size], async () => writeFile(to, await toKtx2(await readFile(from), { kind: what, size, flip: true })));
})));
// The opening was painted for large screens; a phone has no more than about 1,200 lines to show it on.
const film = path.join(FROM, 'film/opening.mp4'), smallFilm = path.join(OUT, 'film/opening.mp4');
await once(smallFilm, [film], 'h264 720 crf24', async () => {
    await run('ffmpeg', ['-y', '-v', 'error', '-i', film, '-vf', 'scale=-2:720:flags=lanczos', '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-g', '48', '-an', '-movflags', '+faststart', smallFilm]);
});
const still = path.join(OUT, 'film/opening.webp');              // its first picture, for before it begins (src/cartoon.js)
await once(still, [film], 'first 720 q80', async () => {
    const png = `${still}.png`;
    await run('ffmpeg', ['-y', '-v', 'error', '-i', film, '-frames:v', '1', '-vf', 'scale=-2:720:flags=lanczos', png]);
    await sharp(png).webp({ quality: 80 }).toFile(still);
    await rm(png);
});
if (!only) {
    for (const dir of ['anims', 'audio', 'fonts', 'vigil']) await copy(dir, (await readdir(path.join(FROM, dir))).filter((f) => !f.startsWith('.')));
    await copy('voices', ['manifest.json', 'v2']);
    for (const dir of ['models', 'env/models', 'env/models/lod']) {       // what the game no longer uses
        for (const f of await readdir(path.join(OUT, dir))) {
            const rel = `${dir}/${f}`;
            if (f.endsWith('.glb') && (dir === 'models' ? !models.includes(rel) : !existsSync(path.join(FROM, rel)))) await rm(path.join(OUT, rel));
        }
    }
}
const sum = (k) => (report.reduce((n, r) => n + r[k], 0) / 1e6).toFixed(0);
console.log(`Models, pictures and film: ${sum('from')} -> ${sum('to')} MB`);
process.exit(0);
