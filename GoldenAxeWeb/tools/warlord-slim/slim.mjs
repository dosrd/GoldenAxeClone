// Builds the bosses' shared body from the Brute model: the man without his axe, at a fifth of the size.
//
//   node tools/warlord-slim/slim.mjs
//
// reads   assets/models/Brute.glb
// writes  assets/models/Warlord.glb
//
// Skeleton, skin weights, triangles and the first UV set are carried over untouched. What goes: the axe and
// its textures, the spare UV sets, and the textures' bulk (normal maps become JPEG). Uses macOS's `sips`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const IN = path.join(ROOT, 'assets/models/Brute.glb');
const OUT = path.join(ROOT, 'assets/models/Warlord.glb');

const DROP_MESH = /axe/i;
// image name -> [longest side, file type, JPEG quality]
const RESIZE = {
    MaleBruteA_StdNM: [1024, 'jpeg', 92],
    MaleBruteA_Body_diffuse: [512, 'png'],          // only the eyelashes use it, and they need its alpha
    MaleBruteA_Bottom_normal: [1024, 'jpeg', 88],
    MaleBruteA_Shoes_normal: [512, 'jpeg', 90],
    MaleBruteA_Hair_diffuse: [512, 'png'],
    MaleBruteA_Moustache_diffuse: [256, 'png'],
    MaleBruteA_Moustache_normal: [256, 'jpeg', 90],
};

const glb = fs.readFileSync(IN);
const jsonLen = glb.readUInt32LE(12);
const src = JSON.parse(glb.subarray(20, 20 + jsonLen).toString('utf8'));
const bin = glb.subarray(20 + jsonLen + 8);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'warlord-'));

const chunks = [];
let offset = 0;
const views = [];
const push = (data, target) => {
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
    chunks.push(data);
    views.push({ buffer: 0, byteOffset: offset, byteLength: data.length, ...(target ? { target } : {}) });
    offset += data.length;
    return views.length - 1;
};

const SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const accessors = [];
const accessorMap = new Map();
const takeAccessor = (i, target) => {
    if (accessorMap.has(i)) return accessorMap.get(i);
    const a = src.accessors[i];
    const v = src.bufferViews[a.bufferView];
    const row = SIZE[a.componentType] * WIDTH[a.type];
    const stride = v.byteStride || row;
    const start = (v.byteOffset || 0) + (a.byteOffset || 0);
    const data = Buffer.alloc(row * a.count);
    for (let k = 0; k < a.count; k++) bin.copy(data, k * row, start + k * stride, start + k * stride + row);
    const { bufferView, byteOffset, ...rest } = a;
    accessors.push({ ...rest, bufferView: push(data, target) });
    accessorMap.set(i, accessors.length - 1);
    return accessors.length - 1;
};

const images = [];
const imageMap = new Map();
const takeImage = (i) => {
    if (imageMap.has(i)) return imageMap.get(i);
    const im = src.images[i];
    const v = src.bufferViews[im.bufferView];
    let data = Buffer.from(bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength));
    let type = im.mimeType;
    const want = RESIZE[im.name];
    if (want) {
        const [side, kind, quality] = want;
        const a = path.join(tmp, `in${i}.${type.endsWith('png') ? 'png' : 'jpg'}`);
        const b = path.join(tmp, `out${i}.${kind === 'png' ? 'png' : 'jpg'}`);
        fs.writeFileSync(a, data);
        execFileSync('sips', ['-Z', String(side), '-s', 'format', kind, ...(quality ? ['-s', 'formatOptions', String(quality)] : []), a, '--out', b], { stdio: 'ignore' });
        data = fs.readFileSync(b);
        type = `image/${kind}`;
    }
    console.log(im.name.padEnd(30), (v.byteLength / 1e3).toFixed(0).padStart(6), 'KB ->', (data.length / 1e3).toFixed(0).padStart(5), 'KB');
    images.push({ name: im.name, mimeType: type, bufferView: push(data) });
    imageMap.set(i, images.length - 1);
    return images.length - 1;
};
const textures = [];
const textureMap = new Map();
const takeTexture = (i) => {
    if (!textureMap.has(i)) {
        const t = src.textures[i];
        textures.push({ ...t, source: takeImage(t.source) });
        textureMap.set(i, textures.length - 1);
    }
    return textureMap.get(i);
};
const materials = [];
const materialMap = new Map();
const takeMaterial = (i) => {
    if (!materialMap.has(i)) {
        const m = structuredClone(src.materials[i]);
        const base = m.pbrMetallicRoughness?.baseColorTexture;
        if (base) base.index = takeTexture(base.index);
        if (m.normalTexture) m.normalTexture.index = takeTexture(m.normalTexture.index);
        materials.push(m);
        materialMap.set(i, materials.length - 1);
    }
    return materialMap.get(i);
};

const meshes = [];
const nodes = src.nodes.map((n) => {
    const out = { ...n };
    if (n.mesh === undefined) return out;
    if (DROP_MESH.test(n.name)) { delete out.mesh; delete out.skin; return out; }      // the node stays, so no index moves
    const m = src.meshes[n.mesh];
    meshes.push({
        ...m,
        primitives: m.primitives.map((p) => {
            const attributes = {};
            for (const [k, v] of Object.entries(p.attributes)) if (!/^TEXCOORD_[1-9]/.test(k)) attributes[k] = takeAccessor(v, 34962);
            return { ...p, attributes, indices: takeAccessor(p.indices, 34963), material: takeMaterial(p.material) };
        }),
    });
    out.mesh = meshes.length - 1;
    return out;
});
const skins = src.skins.map((s) => ({ ...s, inverseBindMatrices: takeAccessor(s.inverseBindMatrices) }));

const out = { ...src, nodes, meshes, skins, accessors, images, textures, materials, bufferViews: views, buffers: [{ byteLength: offset }] };
let json = Buffer.from(JSON.stringify(out), 'utf8');
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
let body = Buffer.concat(chunks);
body = Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4)]);
out.buffers[0].byteLength = body.length;
json = Buffer.from(JSON.stringify(out), 'utf8');
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const head = Buffer.alloc(12);
head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + json.length + 8 + body.length, 8);
const h = (len, kind) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(kind, 4); return b; };
fs.writeFileSync(OUT, Buffer.concat([head, h(json.length, 0x4e4f534a), json, h(body.length, 0x004e4942), body]));
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${path.relative(ROOT, OUT)}: ${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB, was ${(glb.length / 1e6).toFixed(1)} MB`);
