import * as THREE from 'three';

/**
 * The people of Ziklag, in homespun.
 *
 * Most of the villager models were made for a modern street: a red baseball cap, a striped jumper, teal
 * hair, a black leather suit. Here their clothes and hair are dyed again, by hue, in the colours wool and
 * linen had. Skin stays as it is, and so does hair that is brown already. A texture is dyed once, and
 * everyone who wears it shares the result.
 */

// The hue a thing had, in degrees, and the red, green and blue of the dye it gets instead.
const DYES = [
    [0, 0.50, 0.27, 0.19],       // madder
    [35, 0.56, 0.42, 0.26],
    [60, 0.50, 0.43, 0.25],      // weld
    [120, 0.37, 0.37, 0.23],     // olive
    [170, 0.33, 0.25, 0.18],     // walnut
    [195, 0.33, 0.25, 0.18],
    [215, 0.33, 0.35, 0.37],     // faded woad
    [250, 0.34, 0.31, 0.33],
    [300, 0.50, 0.38, 0.32],
    [335, 0.53, 0.34, 0.27],
    [360, 0.50, 0.27, 0.19],
];
const UNDYED = [1.08, 0.94, 0.74];      // plain wool and linen, for whatever was white, grey or black

const step = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};

/** Dye the pixels of one picture, in place. */
function dye(d) {
    for (let i = 0; i < d.length; i += 4) {
        const c = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255];
        const [r, g, b] = c;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const span = max - min;
        const light = (max + min) / 2;
        const sat = span / (1 - Math.abs(2 * light - 1) + 1e-6);
        let hue = 0;
        if (span > 0) hue = 60 * (max === r ? (g - b) / span + (g < b ? 6 : 0) : max === g ? (b - r) / span + 2 : (r - g) / span + 4);

        // Skin lies close round one hue, and so does brown hair. A strong red or orange is cloth, and so is
        // a white with only a breath of that hue in it.
        const off = Math.min(Math.abs(hue - 20), 360 - Math.abs(hue - 20));
        const red = (1 - step(9, 15, Math.min(hue, 360 - hue))) * step(0.5, 0.62, sat) * (1 - step(0.58, 0.7, light));
        const keep = (1 - step(20, 30, off)) * step(0.06, 0.14, span) * (1 - step(0.48, 0.6, span)) * (1 - red) * step(0.1, 0.2, light);

        let k = 0;
        while (k < DYES.length - 2 && DYES[k + 1][0] < hue) k++;
        const near = DYES[k];
        const next = DYES[k + 1];
        const t = (hue - near[0]) / (next[0] - near[0]);
        const coloured = step(0.12, 0.3, sat) * step(0.05, 0.12, span);
        const lum = 0.3 * r + 0.59 * g + 0.11 * b;
        for (let j = 0; j < 3; j++) {
            const dyed = (near[j + 1] + (next[j + 1] - near[j + 1]) * t) * (0.6 + lum * 0.95);
            const plain = (0.23 + lum * 0.42) * UNDYED[j];      // black comes up to brown, white is dulled
            const cloth = plain + (dyed - plain) * coloured;
            d[i + j] = 255 * Math.min(1, cloth + (c[j] - cloth) * keep);
        }
    }
}

const worn = new WeakMap();      // a texture as it came -> as it is worn here

function homespun(tex) {
    if (worn.has(tex)) return worn.get(tex);
    const img = tex.image;
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const picture = ctx.getImageData(0, 0, canvas.width, canvas.height);
    dye(picture.data);
    ctx.putImageData(picture, 0, 0);
    const out = tex.clone();
    out.source = new THREE.Source(canvas);
    out.needsUpdate = true;
    worn.set(tex, out);
    return out;
}

/**
 * Make a villager fit for the road to Ziklag.
 * @param {Fighter3D} f
 * @param {object} def the villager's entry in CAPTIVE_MODELS (stages.js): `redye` and `head` are for this
 */
export function dressVillager(f, def) {
    if (def.head) f.model.traverse((o) => { if (o.isBone && /Head$/.test(o.name)) o.scale.setScalar(def.head); });
    if (!def.redye) return;
    for (const { mat } of f.materials) {
        if (!mat.map || !mat.map.image || mat.transparent || mat.alphaTest > 0) continue;      // hair on cards of its own
        mat.map = homespun(mat.map);
        // Wool has no shine.
        mat.roughness = 0.92;
        mat.metalness = 0;
        mat.roughnessMap = null;
        mat.metalnessMap = null;
        mat.needsUpdate = true;
    }
}
