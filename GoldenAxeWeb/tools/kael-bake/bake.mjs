// Rebuilds Kael's game model from the raw generated one.
//
//   node tools/kael-bake/bake.mjs
//   node tools/kael-bake/bake.mjs "webreach=0.04&kiltsmooth=8" trial.glb    (to try other settings: the
//                                   options bake.html reads, and another file to write instead of the game's)
//
// reads   assets/concepts/Kael_Meshy_raw.glb   (the rigged download from the 3D generator, untouched)
// writes  assets/models/Kael_Meshy.glb         (what the game loads)
//
// The generator's rig cannot be animated by the game as it comes: the arm bones are unnamed and out of
// order, the arm's skin hangs on the collar bone, there are no thumb or twist joints, the kilt follows the shins,
// the legs are spread, and no bone is turned the way the game's animation clips expect. bake.html puts all of that right in a headless Chrome (it needs three.js
// and the game's own clip skeleton); this script serves it, then writes the result into a copy of the
// GLB. Textures, UVs and triangles are carried over untouched.
// Needs Google Chrome; set CHROME to its path if it is not in the usual macOS place.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '../..');
const IN = path.join(ROOT, 'assets/concepts/Kael_Meshy_raw.glb');
const OPTIONS = process.argv[2] || '';
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : path.join(ROOT, 'assets/models/Kael_Meshy.glb');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 8793;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };

function patch(glb, bake) {
    const jsonLen = glb.readUInt32LE(12);
    const json = JSON.parse(glb.slice(20, 20 + jsonLen).toString('utf8'));
    const binLen = glb.readUInt32LE(20 + jsonLen);
    let bin = Buffer.from(glb.slice(20 + jsonLen + 8, 20 + jsonLen + 8 + binLen));

    const indexOf = new Map(json.nodes.map((n, i) => [n.name, i]));
    if (indexOf.size !== json.nodes.length) throw new Error('node names are not unique');
    const need = (name) => { if (!indexOf.has(name)) throw new Error('no node named ' + name); return indexOf.get(name); };

    // same joints in the same order, or the weights would point at the wrong bones
    const skin = json.skins[0];
    skin.joints.forEach((j, k) => { if (json.nodes[j].name !== bake.joints[k]) throw new Error(`joint ${k} is ${json.nodes[j].name}, the bake has ${bake.joints[k]}`); });

    // bones the bake added (twist joints, thumbs): new nodes, and new joints after the ones the file had
    for (const b of bake.nodes) if (b.added) { if (indexOf.has(b.orig)) throw new Error('the file already has a node named ' + b.orig); indexOf.set(b.orig, json.nodes.length); json.nodes.push({ name: b.orig }); }
    for (const name of bake.joints.slice(skin.joints.length)) skin.joints.push(need(name));

    // bones: new parent, place and name
    const boneIdx = bake.nodes.map((b) => need(b.orig));
    const isBone = new Set(boneIdx);
    for (const n of json.nodes) if (n.children) n.children = n.children.filter((c) => !isBone.has(c));
    bake.nodes.forEach((b, k) => {
        const n = json.nodes[boneIdx[k]];
        delete n.scale; delete n.matrix;
        n.translation = b.t; n.rotation = b.r;
        if (b.extras) n.extras = b.extras;      // the loader hands these to the game as the bone's userData
        (json.nodes[need(b.parent)].children ||= []).push(boneIdx[k]);
    });
    bake.nodes.forEach((b, k) => { json.nodes[boneIdx[k]].name = b.name; });
    for (const n of json.nodes) if (n.children && n.children.length === 0) delete n.children;
    json.nodes[need(bake.root[0])].name = bake.root[1];
    skin.name = bake.root[1];

    // buffers: same sizes, new contents
    const prim = json.meshes[0].primitives[0];
    const put = (accIndex, b64, type, comps, count) => {
        const a = json.accessors[accIndex], v = json.bufferViews[a.bufferView];
        const data = Buffer.from(b64, 'base64');
        const size = { 5126: 4, 5121: 1, 5123: 2 }[type];
        if (a.componentType !== type) throw new Error(`accessor ${accIndex} holds type ${a.componentType}, not ${type}`);
        if (v.byteStride && v.byteStride !== size * comps) throw new Error(`accessor ${accIndex} is interleaved`);
        if (a.count !== count || data.length !== count * comps * size) throw new Error(`accessor ${accIndex}: ${a.count} items in the file, ${data.length / (comps * size)} in the bake`);
        data.copy(bin, (v.byteOffset || 0) + (a.byteOffset || 0));
        return a;
    };
    const p = put(prim.attributes.POSITION, bake.position, 5126, 3, bake.count);
    p.min = bake.min; p.max = bake.max;
    put(prim.attributes.NORMAL, bake.normal, 5126, 3, bake.count);
    put(prim.attributes.JOINTS_0, bake.joints0, 5121, 4, bake.count);
    put(prim.attributes.WEIGHTS_0, bake.weights0, 5126, 4, bake.count);
    // bind matrices: one per joint; with joints added they no longer fit where they were, so they go at the end
    const ibm = json.accessors[skin.inverseBindMatrices];
    if (ibm.count === bake.joints.length) put(skin.inverseBindMatrices, bake.ibm, 5126, 16, bake.joints.length);
    else {
        const data = Buffer.from(bake.ibm, 'base64');
        if (data.length !== bake.joints.length * 64) throw new Error('bind matrices do not match the joint count');
        const offset = bin.length + (4 - bin.length % 4) % 4;
        bin = Buffer.concat([bin, Buffer.alloc(offset - bin.length), data]);
        json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.length });
        ibm.bufferView = json.bufferViews.length - 1; delete ibm.byteOffset; ibm.count = bake.joints.length;
        json.buffers[0].byteLength = bin.length;
    }
    json.asset.generator = (json.asset.generator || '') + ' + rest-pose bake';

    let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
    if (jsonBuf.length % 4) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(4 - (jsonBuf.length % 4), 0x20)]);
    const head = Buffer.alloc(12);
    head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + bin.length, 8);
    const jh = Buffer.alloc(8); jh.writeUInt32LE(jsonBuf.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
    const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
    return Buffer.concat([head, jh, jsonBuf, bh, bin]);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kael-bake-'));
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
            const body = Buffer.concat(chunks);
            if (url.pathname === '/__log') { console.log(' ', body.toString()); return; }
            if (url.pathname !== '/__bake') return;
            try {
                const out = patch(fs.readFileSync(IN), JSON.parse(body.toString('utf8')));
                fs.writeFileSync(OUT, out);
                console.log('wrote', process.argv[3] ? OUT : path.relative(ROOT, OUT), out.length, 'bytes');
                finish(0);
            } catch (err) { console.error('FAILED', err.message); finish(1); }
        });
        return;
    }
    const file = url.pathname === '/__bake.html' ? path.join(HERE, 'bake.html') : path.join(ROOT, decodeURIComponent(url.pathname));
    fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(data);
    });
});

server.listen(PORT, '127.0.0.1', () => {
    chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--mute-audio',
        `--user-data-dir=${profile}`, `http://127.0.0.1:${PORT}/__bake.html${OPTIONS ? '?' + OPTIONS : ''}`], { stdio: 'ignore' });
    chrome.on('error', (err) => { console.error('FAILED to start Chrome:', err.message); finish(1); });
    setTimeout(() => { console.error('FAILED: no result after 90 seconds'); finish(1); }, 90000);
});
