// Puts the moves of several downloads of the same rigged animal into one file, untouched.
//
//   node tools/horse-bake/merge.mjs rig.glb out.glb Idle=paw.glb Walk=walk.glb ...
//
// The 3D generator gives every move as a whole model of its own: the same shape, skin and skeleton again,
// with one clip. This keeps the rig's and takes only the clip out of each of the others.
import fs from 'node:fs';

const [rigFile, outFile, ...moves] = process.argv.slice(2);
if (!rigFile || !outFile || !moves.length || moves.some((m) => !m.includes('='))) {
    console.error('usage: node tools/horse-bake/merge.mjs rig.glb out.glb Name=clip.glb ...');
    process.exit(1);
}

function read(file) {
    const b = fs.readFileSync(file);
    if (b.readUInt32LE(0) !== 0x46546c67) throw new Error(file + ' is not a GLB');
    const n = b.readUInt32LE(12);
    return { json: JSON.parse(b.slice(20, 20 + n).toString('utf8')), bin: b.slice(28 + n, 28 + n + b.readUInt32LE(20 + n)) };
}

const rig = read(rigFile);
const { json } = rig;
const parts = [rig.bin];
let size = rig.bin.length;
json.animations = [];

for (const move of moves) {
    const name = move.slice(0, move.indexOf('='));
    const file = move.slice(move.indexOf('=') + 1);
    const from = read(file);
    const same = from.json.nodes.length === json.nodes.length && from.json.nodes.every((n, i) => n.name === json.nodes[i].name
        && ['translation', 'rotation', 'scale'].every((k) => (n[k] || []).every((v, j) => Math.abs(v - (json.nodes[i][k] || [])[j]) < 1e-5)));
    if (!same) throw new Error(`${file} has another skeleton than ${rigFile}`);
    if (from.json.animations?.length !== 1) throw new Error(`${file} should hold one clip, not ${from.json.animations?.length || 0}`);

    const moved = new Map();          // accessor in that file -> accessor in ours
    const take = (i) => {
        if (moved.has(i)) return moved.get(i);
        const { bufferView, byteOffset = 0, ...acc } = from.json.accessors[i];
        const view = from.json.bufferViews[bufferView];
        if (acc.componentType !== 5126 || view.byteStride) throw new Error(`${file}: clip data is not plain floats`);
        const bytes = acc.count * 4 * { SCALAR: 1, VEC3: 3, VEC4: 4 }[acc.type];
        const at = (view.byteOffset || 0) + byteOffset;
        json.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes });
        json.accessors.push({ ...acc, bufferView: json.bufferViews.length - 1 });
        parts.push(from.bin.slice(at, at + bytes));
        size += bytes;
        moved.set(i, json.accessors.length - 1);
        return json.accessors.length - 1;
    };
    const clip = from.json.animations[0];
    json.animations.push({
        name,
        samplers: clip.samplers.map((s) => ({ ...s, input: take(s.input), output: take(s.output) })),
        channels: clip.channels,
    });
    console.log(`${name.padEnd(10)} from ${clip.name}, ${json.accessors[json.animations.at(-1).samplers[0].input].max[0].toFixed(3)} s`);
}

if (size % 4) { const pad = 4 - (size % 4); parts.push(Buffer.alloc(pad)); size += pad; }
json.buffers[0].byteLength = size;
let js = Buffer.from(JSON.stringify(json), 'utf8');
if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - (js.length % 4), 0x20)]);
const head = Buffer.alloc(20);
head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + js.length + size, 8);
head.writeUInt32LE(js.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
const binHead = Buffer.alloc(8); binHead.writeUInt32LE(size, 0); binHead.writeUInt32LE(0x004e4942, 4);
fs.writeFileSync(outFile, Buffer.concat([head, js, binHead, ...parts]));
console.log('wrote', outFile, 28 + js.length + size, 'bytes');
