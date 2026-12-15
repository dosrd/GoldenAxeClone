// Builds the riders' horse for the game from the rigged one the 3D generator made.
//
//   node tools/horse-bake/bake.mjs [outfile]
//
// reads   assets/concepts/BronzeHorse_Meshy_raw.glb   (rig and bought moves, untouched; merge.mjs made it)
// writes  assets/models/BronzeHorse_Meshy.glb         (what the game loads)
//
// The generator's moves come from a library and were fitted to this horse by machine: the forehooves sink,
// the hindhooves float, and they all slide. bake.html, in a headless Chrome, plants every hoof where and for
// as long as it carries weight, gives each gait the pace the game needs, mirrors the turn, and makes the
// rear-up, which the library does not have. This script serves that page and writes the result into a copy
// of the GLB. Shape, texture and skin weights are carried over untouched, but for one loose thread of mesh.
//
// In the file it writes: metres, nose to +Z, hooves on y = 0, the middle of the saddle over the origin.
//   Saddle               empty node that follows the seat, for the rider
//   BitL, BitR           the same at the two bit rings, and
//   ReinL, ReinR         beside the neck: a rein runs from the bit past here to the rider's hand
//   RootMotion           an empty node that moves as the game should move the horse during a clip: the
//                        hooves do not slide when the two agree (a gait's pace is its last z / its length)
// Needs Google Chrome; set CHROME to its path if it is not in the usual macOS place.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '../..');
const IN = path.join(ROOT, 'assets/concepts/BronzeHorse_Meshy_raw.glb');
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'assets/models/BronzeHorse_Meshy.glb');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript' };

// The generator left a thread hanging from the right side of the noseband, 20 cm long and joined to nothing.
// Finds the pieces the mesh falls into and takes that one out of the triangle list.
function dropThread(json, bin) {
    const prim = json.meshes[0].primitives[0];
    const list = (i, T, n) => {
        const a = json.accessors[i], v = json.bufferViews[a.bufferView];
        if (v.byteStride && v.byteStride !== n * T.BYTES_PER_ELEMENT) throw new Error('interleaved mesh data');
        const at = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0);
        return new T(bin.buffer, at, a.count * n);
    };
    const pos = list(prim.attributes.POSITION, Float32Array, 3);
    const acc = json.accessors[prim.indices];
    const idx = list(prim.indices, { 5123: Uint16Array, 5125: Uint32Array }[acc.componentType], 1);
    const seen = new Map(), weld = [];
    for (let i = 0; i < pos.length; i += 3) {
        const key = [pos[i], pos[i + 1], pos[i + 2]].map((v) => v.toFixed(5)).join();
        if (!seen.has(key)) seen.set(key, seen.size);
        weld.push(seen.get(key));
    }
    const up = [...Array(seen.size).keys()];
    const root = (x) => { while (up[x] !== x) x = up[x] = up[up[x]]; return x; };
    for (let t = 0; t < idx.length; t += 3) for (const k of [1, 2]) up[root(weld[idx[t + k]])] = root(weld[idx[t]]);
    const pieces = new Map();
    for (let t = 0; t < idx.length; t += 3) { const r = root(weld[idx[t]]); pieces.set(r, [...(pieces.get(r) || []), t]); }
    // small, at the muzzle, and reaching below the chin: only the thread is all three
    const found = [...pieces.values()].filter((p) => p.length < 60
        && p.every((t) => pos[idx[t] * 3 + 2] > 0.43) && p.some((t) => pos[idx[t] * 3 + 1] < 0.14));
    if (found.length !== 1) throw new Error(`expected one loose thread on the mesh, found ${found.length}`);
    const gone = new Set(found[0]);
    let to = 0;
    for (let t = 0; t < idx.length; t += 3) if (!gone.has(t)) { idx.copyWithin(to, t, t + 3); to += 3; }
    acc.count = to;
}

function patch(glb, bake) {
    const jsonLen = glb.readUInt32LE(12);
    const json = JSON.parse(glb.slice(20, 20 + jsonLen).toString('utf8'));
    const bin = Buffer.from(Uint8Array.from(glb.subarray(28 + jsonLen, 28 + jsonLen + glb.readUInt32LE(20 + jsonLen))).buffer);
    dropThread(json, bin);

    // the generator's own clips are not wanted any more: drop them and the data only they used
    const keep = new Set();
    for (const m of json.meshes) for (const p of m.primitives) { for (const a of Object.values(p.attributes)) keep.add(a); if (p.indices !== undefined) keep.add(p.indices); }
    for (const s of json.skins) if (s.inverseBindMatrices !== undefined) keep.add(s.inverseBindMatrices);
    const parts = [], views = [], accessors = [], viewOf = new Map(), accOf = new Map();
    let size = 0;
    const addView = (buf, extra = {}) => {
        const pad = (4 - (size % 4)) % 4;
        if (pad) { parts.push(Buffer.alloc(pad)); size += pad; }
        views.push({ buffer: 0, byteOffset: size, byteLength: buf.length, ...extra });
        parts.push(buf); size += buf.length;
        return views.length - 1;
    };
    const carry = (i) => {
        if (!viewOf.has(i)) {
            const { buffer, byteOffset = 0, byteLength, ...extra } = json.bufferViews[i];
            viewOf.set(i, addView(bin.slice(byteOffset, byteOffset + byteLength), extra));
        }
        return viewOf.get(i);
    };
    [...keep].sort((a, b) => a - b).forEach((i) => { accOf.set(i, accessors.length); accessors.push({ ...json.accessors[i], bufferView: carry(json.accessors[i].bufferView) }); });
    for (const m of json.meshes) {
        delete m.extras;   // a per-face list of the generator's own
        for (const p of m.primitives) { for (const k of Object.keys(p.attributes)) p.attributes[k] = accOf.get(p.attributes[k]); if (p.indices !== undefined) p.indices = accOf.get(p.indices); }
    }
    for (const s of json.skins) if (s.inverseBindMatrices !== undefined) s.inverseBindMatrices = accOf.get(s.inverseBindMatrices);
    for (const im of json.images) im.bufferView = carry(im.bufferView);
    json.bufferViews = views;
    json.accessors = accessors;

    const addFloats = (arr, type, comps, range) => {
        const acc = { bufferView: addView(Buffer.from(new Float32Array(arr).buffer)), componentType: 5126, count: arr.length / comps, type };
        if (range) { acc.min = [Math.min(...arr)]; acc.max = [Math.max(...arr)]; }
        accessors.push(acc);
        return accessors.length - 1;
    };

    // three.js drops these characters from the names it loads, and bake.html knows the bones by those names
    const indexOf = new Map(json.nodes.map((n, i) => [n.name.replace(/[[\].:/]/g, ''), i]));
    if (indexOf.size !== json.nodes.length) throw new Error('node names are not unique');
    const node = (name) => { if (!indexOf.has(name)) throw new Error('no node named ' + name); return indexOf.get(name); };

    // one node over mesh and skeleton gives the horse its size and sets it on the ground
    const scene = json.scenes[json.scene || 0];
    json.nodes.push({ name: 'HorseStance', children: scene.nodes, translation: bake.stance.t, scale: [bake.stance.s, bake.stance.s, bake.stance.s] });
    scene.nodes = [json.nodes.length - 1];
    indexOf.set('HorseStance', json.nodes.length - 1);
    json.nodes.push({ name: 'RootMotion' });
    scene.nodes.push(json.nodes.length - 1);
    indexOf.set('RootMotion', json.nodes.length - 1);
    for (const s of bake.sockets) {
        json.nodes.push({ name: s.name, translation: s.t, rotation: s.r, scale: s.s });
        const parent = json.nodes[node(s.parent)];
        parent.children = [...(parent.children || []), json.nodes.length - 1];
    }

    json.animations = bake.clips.map((c) => {
        const time = addFloats(c.times, 'SCALAR', 1, true);
        const anim = { name: c.name, samplers: [], channels: [] };
        for (const t of c.tracks) {
            const vec = t.path === 'translation';
            anim.samplers.push({ input: time, output: addFloats(t.values, vec ? 'VEC3' : 'VEC4', vec ? 3 : 4), interpolation: 'LINEAR' });
            anim.channels.push({ sampler: anim.samplers.length - 1, target: { node: node(t.node), path: t.path } });
        }
        return anim;
    });
    json.asset.generator = (json.asset.generator || '') + ' + horse bake';

    if (size % 4) { const pad = 4 - (size % 4); parts.push(Buffer.alloc(pad)); size += pad; }
    json.buffers[0].byteLength = size;
    let js = Buffer.from(JSON.stringify(json), 'utf8');
    if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - (js.length % 4), 0x20)]);
    const head = Buffer.alloc(20);
    head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + js.length + size, 8);
    head.writeUInt32LE(js.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
    const bh = Buffer.alloc(8); bh.writeUInt32LE(size, 0); bh.writeUInt32LE(0x004e4942, 4);
    return Buffer.concat([head, js, bh, ...parts]);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'horse-bake-'));
let chrome = null;
const finish = (code) => {
    if (chrome) chrome.kill('SIGKILL');
    server.close();
    setTimeout(() => { fs.rmSync(profile, { recursive: true, force: true }); process.exit(code); }, 300);
};

const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'POST') {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            res.end('ok');
            const body = Buffer.concat(chunks).toString('utf8');
            if (url.pathname === '/__log') { console.log(' ', body); return; }
            if (url.pathname === '/__fail') { console.error('FAILED', body); finish(1); return; }
            if (url.pathname !== '/__bake') return;
            try {
                const out = patch(fs.readFileSync(IN), JSON.parse(body));
                fs.writeFileSync(OUT, out);
                console.log('wrote', path.relative(process.cwd(), OUT), out.length, 'bytes');
                finish(0);
            } catch (err) { console.error('FAILED', err.message); finish(1); }
        });
        return;
    }
    const file = path.join(ROOT, path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.statusCode = 404; res.end(); return; }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
});
server.listen(0, '127.0.0.1', () => {
    chrome = spawn(CHROME, ['--headless=new', `--user-data-dir=${profile}`, '--no-first-run',
        `http://127.0.0.1:${server.address().port}/tools/horse-bake/bake.html`], { stdio: 'ignore' });
});
setTimeout(() => { console.error('FAILED: timed out'); finish(1); }, 120000).unref();
