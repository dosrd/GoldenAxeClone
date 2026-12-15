// Builds a character's game model from the rigged one the 3D generator made.
//
//   node tools/meshy-bake/bake.mjs Tirza
//   node tools/meshy-bake/bake.mjs Tirza "fingers=keep" trial.glb   (other settings, and another file to write)
//   node tools/meshy-bake/bake.mjs Tirza "" trial.glb               (no settings at all: the generator's own build)
//
// reads   assets/concepts/<Name>_Meshy_raw.glb   (the rigged download, untouched)
// writes  assets/models/<Name>_Meshy.glb         (what the game loads)
//
// The generator names its bones as the game's clips do, but it does not turn them the same way, and its
// characters stand with arms a little low and legs apart. bake.html lays the limbs in the clips' T-pose,
// makes that the model's shape and turns every bone as the clips expect, in a headless Chrome (it needs
// three.js and the game's own clip skeleton); this script serves it, then writes the result into a copy
// of the GLB. Textures, UVs, triangles and skin weights are carried over untouched.
// Needs Google Chrome; set CHROME to its path if it is not in the usual macOS place.
// Kael has his own tool, tools/kael-bake: his older rig needed repairs these do not.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '../..');
const NAME = process.argv[2];
if (!NAME || !/^[A-Za-z0-9_]+$/.test(NAME)) { console.error('usage: node tools/meshy-bake/bake.mjs <Name> [options] [outfile]'); process.exit(1); }
const IN_REL = `assets/concepts/${NAME}_Meshy_raw.glb`;
const IN = path.join(ROOT, IN_REL);
if (!fs.existsSync(IN)) { console.error('no such file:', IN_REL); process.exit(1); }
// A character's own settings, used when its name is given without any. bake.html explains each.
const SETTINGS = {
    // thicker legs and a curvier body than the generator gave her
    Tirza: 'shape=thigh:0.34,knee:0.18,calf:0.20,hips:0.13,seat:0.22,waist:0.09,bust:0.10',
};
const OPTIONS = process.argv[3] ?? SETTINGS[NAME] ?? '';
const OUT = process.argv[4] ? path.resolve(process.argv[4]) : path.join(ROOT, `assets/models/${NAME}_Meshy.glb`);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 8794;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };

function patch(glb, bake) {
    const jsonLen = glb.readUInt32LE(12);
    const json = JSON.parse(glb.slice(20, 20 + jsonLen).toString('utf8'));
    const binLen = glb.readUInt32LE(20 + jsonLen);
    const bin = Buffer.from(glb.slice(20 + jsonLen + 8, 20 + jsonLen + 8 + binLen));

    const indexOf = new Map(json.nodes.map((n, i) => [n.name, i]));
    if (indexOf.size !== json.nodes.length) throw new Error('node names are not unique');
    const need = (name) => { if (!indexOf.has(name)) throw new Error('no node named ' + name); return indexOf.get(name); };

    // same joints in the same order, or the weights would point at the wrong bones
    const skin = json.skins[0];
    if (skin.joints.length !== bake.joints.length) throw new Error(`the file has ${skin.joints.length} joints, the bake ${bake.joints.length}`);
    skin.joints.forEach((j, k) => { if (json.nodes[j].name !== bake.joints[k]) throw new Error(`joint ${k} is ${json.nodes[j].name}, the bake has ${bake.joints[k]}`); });

    // bones: same parents, new place and direction
    for (const b of bake.nodes) {
        const n = json.nodes[need(b.orig)];
        if (!(json.nodes[need(b.parent)].children || []).includes(need(b.orig))) throw new Error(`${b.orig} is no longer under ${b.parent}`);
        delete n.scale; delete n.matrix;
        n.translation = b.t; n.rotation = b.r;
    }
    json.nodes[need(bake.root[0])].name = bake.root[1];
    skin.name = bake.root[1];

    // buffers: same sizes, new contents
    const prim = json.meshes[0].primitives[0];
    const put = (accIndex, b64, comps, count) => {
        const a = json.accessors[accIndex], v = json.bufferViews[a.bufferView];
        const data = Buffer.from(b64, 'base64');
        if (a.componentType !== 5126) throw new Error(`accessor ${accIndex} does not hold floats`);
        if (v.byteStride && v.byteStride !== 4 * comps) throw new Error(`accessor ${accIndex} is interleaved`);
        if (a.count !== count || data.length !== count * comps * 4) throw new Error(`accessor ${accIndex}: ${a.count} items in the file, ${data.length / (comps * 4)} in the bake`);
        data.copy(bin, (v.byteOffset || 0) + (a.byteOffset || 0));
        return a;
    };
    const p = put(prim.attributes.POSITION, bake.position, 3, bake.count);
    p.min = bake.min; p.max = bake.max;
    put(prim.attributes.NORMAL, bake.normal, 3, bake.count);
    if (prim.attributes.TANGENT !== undefined) {
        if (!bake.tangent) throw new Error('the file has tangents, the bake none');
        put(prim.attributes.TANGENT, bake.tangent, 4, bake.count);
    }
    put(skin.inverseBindMatrices, bake.ibm, 16, bake.joints.length);
    json.asset.generator = (json.asset.generator || '') + ' + rest-pose bake';

    let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
    if (jsonBuf.length % 4) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(4 - (jsonBuf.length % 4), 0x20)]);
    const head = Buffer.alloc(12);
    head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + bin.length, 8);
    const jh = Buffer.alloc(8); jh.writeUInt32LE(jsonBuf.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
    const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
    return Buffer.concat([head, jh, jsonBuf, bh, bin]);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'meshy-bake-'));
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
                console.log('wrote', process.argv[4] ? OUT : path.relative(ROOT, OUT), out.length, 'bytes');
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
    const query = `file=/${IN_REL}${OPTIONS ? '&' + OPTIONS : ''}`;
    chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--mute-audio',
        `--user-data-dir=${profile}`, `http://127.0.0.1:${PORT}/__bake.html?${query}`], { stdio: 'ignore' });
    chrome.on('error', (err) => { console.error('FAILED to start Chrome:', err.message); finish(1); });
    setTimeout(() => { console.error('FAILED: no result after 90 seconds'); finish(1); }, 90000);
});
