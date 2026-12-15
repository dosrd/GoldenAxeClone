// Builds a dog's game model from the rigged one the 3D generator made.
//
//   node tools/dog-bake/bake.mjs WarHound
//   node tools/dog-bake/bake.mjs Hellhound [outfile]
//
// reads   assets/concepts/<Name>_Meshy_raw.glb   (the rigged download, untouched)
//         assets/models/Wolf.glb                 (whose moves the dog learns)
// writes  assets/models/<Name>_Meshy.glb         (what the game loads)
//
// The generator's dog stands at the angle of its concept picture and knows no moves. bake.html, in a
// headless Chrome, turns it nose to +Z with its paws on the ground and carries the wolf's clips over to
// its own skeleton (body by rotation, legs by reaching for where the wolf's paws go). This script serves
// that page and writes the clips, the stance and, for a burning dog, a glow map into a copy of the GLB.
// Shape, textures and skin weights are carried over untouched.
// Needs Google Chrome; set CHROME to its path if it is not in the usual macOS place.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '../..');
const NAME = process.argv[2];
if (!NAME || !/^[A-Za-z0-9_]+$/.test(NAME)) { console.error('usage: node tools/dog-bake/bake.mjs <Name> [outfile]'); process.exit(1); }
const IN = path.join(ROOT, `assets/concepts/${NAME}_Meshy_raw.glb`);
if (!fs.existsSync(IN)) { console.error('no such file:', path.relative(ROOT, IN)); process.exit(1); }
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : path.join(ROOT, `assets/models/${NAME}_Meshy.glb`);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript' };

function patch(glb, bake) {
    const jsonLen = glb.readUInt32LE(12);
    const json = JSON.parse(glb.slice(20, 20 + jsonLen).toString('utf8'));
    const binLen = glb.readUInt32LE(20 + jsonLen);
    const parts = [glb.slice(28 + jsonLen, 28 + jsonLen + binLen)];
    let size = binLen;
    const addView = (buf) => {
        const pad = (4 - (size % 4)) % 4;
        if (pad) { parts.push(Buffer.alloc(pad)); size += pad; }
        json.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: buf.length });
        parts.push(buf); size += buf.length;
        return json.bufferViews.length - 1;
    };
    const addFloats = (arr, type, comps, range) => {
        const acc = { bufferView: addView(Buffer.from(new Float32Array(arr).buffer)), componentType: 5126, count: arr.length / comps, type };
        if (range) { acc.min = [Math.min(...arr)]; acc.max = [Math.max(...arr)]; }
        json.accessors.push(acc);
        return json.accessors.length - 1;
    };

    for (const m of json.meshes) delete m.extras;   // a per-face list of the generator's own, 60 KB of it

    // three.js drops these characters from the names it loads, and bake.html knows the bones by those names
    const indexOf = new Map(json.nodes.map((n, i) => [n.name.replace(/[[\].:/]/g, ''), i]));
    if (indexOf.size !== json.nodes.length) throw new Error('node names are not unique');
    json.animations = bake.clips.map((c) => {
        const time = addFloats(c.times, 'SCALAR', 1, true);
        const anim = { name: c.name, samplers: [], channels: [] };
        for (const t of c.tracks) {
            if (!indexOf.has(t.bone)) throw new Error('no node named ' + t.bone);
            const vec = t.path === 'translation';
            anim.samplers.push({ input: time, output: addFloats(t.values, vec ? 'VEC3' : 'VEC4', vec ? 3 : 4), interpolation: 'LINEAR' });
            anim.channels.push({ sampler: anim.samplers.length - 1, target: { node: indexOf.get(t.bone), path: t.path } });
        }
        return anim;
    });

    // one node over mesh and skeleton turns the dog straight and sets it on the ground
    const scene = json.scenes[json.scene || 0];
    json.nodes.push({ name: 'DogStance', children: scene.nodes, translation: bake.stance.t, rotation: bake.stance.r });
    scene.nodes = [json.nodes.length - 1];

    if (bake.glow) {
        json.images.push({ bufferView: addView(Buffer.from(bake.glow, 'base64')), mimeType: 'image/jpeg' });
        json.textures.push({ source: json.images.length - 1, ...(json.textures[0].sampler !== undefined ? { sampler: json.textures[0].sampler } : {}) });
        json.materials[0].emissiveTexture = { index: json.textures.length - 1 };
        json.materials[0].emissiveFactor = [1, 1, 1];
    }
    json.asset.generator = (json.asset.generator || '') + ' + dog bake';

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

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dog-bake-'));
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
        `http://127.0.0.1:${server.address().port}/tools/dog-bake/bake.html?name=${NAME}`], { stdio: 'ignore' });
});
setTimeout(() => { console.error('FAILED: timed out'); finish(1); }, 120000).unref();
