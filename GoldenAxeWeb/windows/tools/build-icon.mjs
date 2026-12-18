/**
 * Makes the app's icon, app/icon.ico (and icon.png for the window), from the same picture as the Android app's:
 * android/store-icon.png, cut out of the film's painting of Adino. Run it again if that picture changes.
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FROM = path.join(HERE, '..', '..', 'android', 'store-icon.png'), TO = path.join(HERE, '..', 'app');
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];      // what Windows asks for, from the title bar to the desktop

/** The picture at one size, with its corners rounded off. */
async function at(size) {
    const corners = Buffer.from(`<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${size * 0.16}" /></svg>`);
    return sharp(FROM).resize(size, size, { kernel: 'lanczos3' }).ensureAlpha().composite([{ input: corners, blend: 'dest-in' }]);
}

/** One picture as Windows has it inside an icon: from the bottom row up, blue first, and a mask nobody reads after it. */
async function bitmap(size) {
    const rgba = await (await at(size)).raw().toBuffer();
    const head = Buffer.alloc(40);
    head.writeUInt32LE(40, 0);
    head.writeInt32LE(size, 4);
    head.writeInt32LE(size * 2, 8);
    head.writeUInt16LE(1, 12);
    head.writeUInt16LE(32, 14);
    const pixels = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const from = ((size - 1 - y) * size + x) * 4, to = (y * size + x) * 4;
            pixels[to] = rgba[from + 2];
            pixels[to + 1] = rgba[from + 1];
            pixels[to + 2] = rgba[from];
            pixels[to + 3] = rgba[from + 3];
        }
    }
    return Buffer.concat([head, pixels, Buffer.alloc(Math.ceil(size / 32) * 4 * size)]);
}

const pictures = [];
for (const size of SIZES) pictures.push(size < 256 ? await bitmap(size) : await (await at(size)).png().toBuffer());
const list = Buffer.alloc(6 + 16 * SIZES.length);
list.writeUInt16LE(1, 2);
list.writeUInt16LE(SIZES.length, 4);
let where = list.length;
SIZES.forEach((size, i) => {
    const entry = 6 + 16 * i;
    list[entry] = list[entry + 1] = size % 256;        // 0 stands for 256
    list.writeUInt16LE(1, entry + 4);
    list.writeUInt16LE(32, entry + 6);
    list.writeUInt32LE(pictures[i].length, entry + 8);
    list.writeUInt32LE(where, entry + 12);
    where += pictures[i].length;
});
await writeFile(path.join(TO, 'icon.ico'), Buffer.concat([list, ...pictures]));
await (await at(256)).png().toFile(path.join(TO, 'icon.png'));
console.log(`The icon is ready: ${SIZES.length} sizes`);
