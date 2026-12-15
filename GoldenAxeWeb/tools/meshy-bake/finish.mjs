// Turns a generated body into a finished one: metal that shines, embers that burn, plates that do not bend.
//
//   node tools/meshy-bake/finish.mjs Malchor
//   node tools/meshy-bake/finish.mjs Malchor trial.glb      (another file to write)
//   MAPS=<folder> node tools/meshy-bake/finish.mjs Malchor  (also leave the four pictures there, to look at)
//
// reads   assets/concepts/<Name>_Meshy_raw.glb            (by way of bake.mjs, which gives it the game's skeleton)
//         tools/meshy-bake/finish/<Name>.js               (what this body is made of)
// writes  assets/models/<Name>_Meshy.glb                  (what the game loads)
//
// The generator paints a colour picture and no more. finish.html reads that picture and makes the rest from it:
// metal and roughness, glow, relief, and a repair here and there. This script serves it in a headless Chrome and
// writes what it hands back into the GLB. Plates the recipe calls stiff get two joints of their own beside the limb
// they guard; each carries `extras.follows` and `extras.share`, and src/warlords.js turns it that far with the limb.
// The recipe's `marks` become empty nodes on a joint: `Lips` is where src/fighter.js sets a horn.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '../..');
const NAME = process.argv[2];
const RECIPE = path.join(HERE, 'finish', `${NAME}.js`);
if (!NAME || !/^[A-Za-z0-9_]+$/.test(NAME)) { console.error('usage: node tools/meshy-bake/finish.mjs <Name> [outfile]'); process.exit(1); }
if (!fs.existsSync(RECIPE)) { console.error('no recipe:', path.relative(ROOT, RECIPE)); process.exit(1); }
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : path.join(ROOT, `assets/models/${NAME}_Meshy.glb`);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 8795;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'meshy-finish-'));
const BAKED = path.join(work, 'baked.glb');
const bake = spawnSync(process.execPath, [path.join(HERE, 'bake.mjs'), NAME, ...(process.env.BAKE === undefined ? [''] : [process.env.BAKE]), BAKED], { stdio: 'inherit' });
if (bake.status !== 0 || !fs.existsSync(BAKED)) { console.error('FAILED: bake.mjs did not write a model'); process.exit(1); }

const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const ARRAYS = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };

function patch(glb, made) {
    const jsonLen = glb.readUInt32LE(12);
    const json = JSON.parse(glb.slice(20, 20 + jsonLen).toString('utf8'));
    const bin = glb.slice(20 + jsonLen + 8);
    const views = json.bufferViews.map((v) => Buffer.from(bin.slice(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength)));
    const put = (data) => { json.bufferViews.push({ buffer: 0 }); views.push(data); return json.bufferViews.length - 1; };
    const read = (accessor) => {
        const a = json.accessors[accessor], v = json.bufferViews[a.bufferView], T = ARRAYS[a.componentType];
        if (v.byteStride && v.byteStride !== SIZES[a.type] * T.BYTES_PER_ELEMENT) throw new Error(`accessor ${accessor} is interleaved`);
        const b = views[a.bufferView], from = a.byteOffset || 0;
        return { a, data: new T(b.buffer.slice(b.byteOffset + from, b.byteOffset + from + a.count * SIZES[a.type] * T.BYTES_PER_ELEMENT)) };
    };
    // a view of its own for changed data, so nothing else in the old one is touched
    const write = (accessor, data) => { const a = json.accessors[accessor]; const target = json.bufferViews[a.bufferView].target; a.bufferView = put(Buffer.from(data.buffer, data.byteOffset, data.byteLength)); if (target) json.bufferViews[a.bufferView].target = target; delete a.byteOffset; };

    // --- Pictures ---
    const material = json.materials[0];
    const picture = (name, b64, mimeType) => {
        json.images.push({ name, mimeType, bufferView: put(Buffer.from(b64, 'base64')) });
        json.textures.push({ source: json.images.length - 1, ...(json.textures[0].sampler !== undefined ? { sampler: json.textures[0].sampler } : {}) });
        return { index: json.textures.length - 1 };
    };
    const first = json.images[json.textures[material.pbrMetallicRoughness.baseColorTexture.index].source];
    views[first.bufferView] = Buffer.from(made.base, 'base64');
    first.mimeType = 'image/jpeg';
    Object.assign(material.pbrMetallicRoughness, { metallicFactor: 1, roughnessFactor: 1, metallicRoughnessTexture: picture('Surface', made.surface, 'image/png') });
    material.normalTexture = picture('Relief', made.bumps, 'image/png');
    material.emissiveTexture = picture('Glow', made.glow, 'image/jpeg');
    material.emissiveFactor = [1, 1, 1];

    // --- Stiff plates ---
    const prim = json.meshes[0].primitives[0], skin = json.skins[0];
    const bare = (n) => (n || '').replace('mixamorig:', '');
    const node = (name) => { const i = json.nodes.findIndex((n) => bare(n.name) === name); if (i < 0) throw new Error('no bone named ' + name); return i; };
    const joints = read(prim.attributes.JOINTS_0), weights = read(prim.attributes.WEIGHTS_0), ibm = read(skin.inverseBindMatrices);
    if (joints.a.count !== made.count) throw new Error(`the file has ${joints.a.count} vertices, the page saw ${made.count}`);
    if (weights.a.componentType !== 5126) throw new Error('weights are not floats');
    let inverses = [...ibm.data];
    for (const { joints: pair, on, follows, verts, outer } of made.stiff) {
        const parent = node(on), limb = json.nodes[node(follows)];
        if (!(json.nodes[parent].children || []).includes(node(follows))) throw new Error(`${follows} does not hang from ${on}`);
        const p = skin.joints.indexOf(parent), first = skin.joints.length;
        for (const [name, share] of pair) {
            json.nodes.push({ name, translation: [...limb.translation], extras: { follows, share } });
            json.nodes[parent].children.push(json.nodes.length - 1);
            // it stands at the limb's joint and is turned as the parent is, so its bind matrix is the parent's moved there
            const m = inverses.slice(p * 16, p * 16 + 16);
            for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[c * 4 + r] -= limb.translation[r] * m[c * 4 + 3];
            inverses.push(...m);
            skin.joints.push(json.nodes.length - 1);
        }
        verts.forEach((v, i) => {
            joints.data.set([first, first + 1, 0, 0], v * 4);
            weights.data.set([1 - outer[i], outer[i], 0, 0], v * 4);
        });
        console.log(`  ${pair.map(([name]) => name).join(', ')}: ${verts.length} vertices beside ${follows}`);
    }
    write(prim.attributes.JOINTS_0, joints.data);
    write(prim.attributes.WEIGHTS_0, weights.data);
    write(skin.inverseBindMatrices, Float32Array.from(inverses));
    json.accessors[skin.inverseBindMatrices].count = skin.joints.length;

    // --- Marks: points the game looks for, each riding on a joint and turned as the body is ---
    for (const { name, on, at } of made.marks) {
        const parent = node(on), j = skin.joints.indexOf(parent) * 16;
        const m = inverses.slice(j, j + 16);                              // from the body's space to the joint's
        for (let r = 0; r < 3; r++) m[12 + r] += m[r] * at[0] + m[4 + r] * at[1] + m[8 + r] * at[2];
        json.nodes.push({ name, matrix: m });
        (json.nodes[parent].children ||= []).push(json.nodes.length - 1);
        console.log(`  ${name}: on ${on}`);
    }
    json.asset.generator += ' + finish';

    // --- Pack: drop what nothing points to any more ---
    const used = new Set([...json.accessors.map((a) => a.bufferView), ...json.images.map((i) => i.bufferView)]);
    const place = new Map();
    const chunks = [];
    let at = 0;
    const kept = [];
    json.bufferViews.forEach((v, i) => {
        if (!used.has(i)) return;
        const pad = (4 - (views[i].length % 4)) % 4;
        place.set(i, kept.length);
        kept.push({ ...v, buffer: 0, byteOffset: at, byteLength: views[i].length });
        chunks.push(views[i], Buffer.alloc(pad));
        at += views[i].length + pad;
    });
    for (const a of json.accessors) a.bufferView = place.get(a.bufferView);
    for (const i of json.images) i.bufferView = place.get(i.bufferView);
    json.bufferViews = kept;
    json.buffers = [{ byteLength: at }];

    let text = Buffer.from(JSON.stringify(json), 'utf8');
    if (text.length % 4) text = Buffer.concat([text, Buffer.alloc(4 - (text.length % 4), 0x20)]);
    const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
    head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + text.length + 8 + at, 8);
    jh.writeUInt32LE(text.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
    bh.writeUInt32LE(at, 0); bh.writeUInt32LE(0x004e4942, 4);
    return Buffer.concat([head, jh, text, bh, ...chunks]);
}

let chrome = null;
const finish = (code) => {
    if (chrome) chrome.kill('SIGKILL');
    server.close();
    setTimeout(() => { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }); process.exit(code); }, 300);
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
            if (url.pathname !== '/__finish') return;
            try {
                const made = JSON.parse(body.toString('utf8'));
                if (process.env.MAPS) for (const [k, ext] of [['base', 'jpg'], ['surface', 'png'], ['glow', 'jpg'], ['bumps', 'png']]) fs.writeFileSync(path.join(process.env.MAPS, `${NAME}_${k}.${ext}`), Buffer.from(made[k], 'base64'));
                const out = patch(fs.readFileSync(BAKED), made);
                fs.writeFileSync(OUT, out);
                console.log('wrote', process.argv[3] ? OUT : path.relative(ROOT, OUT), out.length, 'bytes');
                finish(0);
            } catch (err) { console.error('FAILED', err.message); finish(1); }
        });
        return;
    }
    const own = { '/__finish.html': path.join(HERE, 'finish.html'), '/__recipe.js': RECIPE, '/__in.glb': BAKED }[url.pathname];
    const file = own || path.join(ROOT, decodeURIComponent(url.pathname));
    fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(data);
    });
});
server.listen(PORT, '127.0.0.1', () => {
    chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--mute-audio',
        `--user-data-dir=${path.join(work, 'chrome')}`, `http://127.0.0.1:${PORT}/__finish.html`], { stdio: 'ignore' });
    chrome.on('error', (err) => { console.error('FAILED to start Chrome:', err.message); finish(1); });
    setTimeout(() => { console.error('FAILED: no result after 150 seconds'); finish(1); }, 150000);
});
