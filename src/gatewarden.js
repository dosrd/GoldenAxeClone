import * as THREE from 'three';
import { harnessTextures, lookup, PlateSet, shoulderPivot, surface } from './knightArmor.js';

// Paladin has one colour atlas and no roughness or metalness map. Keep its
// engraved lines, shadows and normal map. Bake the two missing channels once,
// shared by the title model and every subsequent fighter.
const finishes = new WeakMap();

export function finishGatewarden(mat, retouch) {
    const source = mat.map;
    if (!source) return;
    mat.map = retouch(source, 'gatewarden', (ctx, w, h) => {
        const pixels = ctx.getImageData(0, 0, w, h);
        const rgb = pixels.data;
        const packed = new Uint8Array(rgb.length);
        for (let i = 0; i < rgb.length; i += 4) {
            const u = (i / 4 % w) / w, v = Math.floor(i / 4 / w) / h;
            const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
            const head = (u < 0.294 && v > 0.664 && v < 0.823) || (u < 0.056 && v > 0.61 && v < 0.68);
            const eye = u > 0.508 && u < 0.564 && v > 0.296 && v < 0.351;
            let rough, metal;
            if (head || eye) {
                rough = eye ? 54 : 154;
                metal = 0;
            } else if (b > r + 2 && b > g + 2 && (u < 0.32 || u > 0.85)) {
                // The pleated surcoat and collar are indigo in the source.
                rgb[i] = 14 + 3.4 * b;
                rgb[i + 1] = 3 + b * 0.54;
                rgb[i + 2] = 6 + b * 0.68;
                rough = 213;
                metal = 0;
            } else if (r > b + 10 && r > g) {
                // Burnished brass inlay. Preserve the darker grime in the cuts.
                rgb[i] = 3.25 * r;
                rgb[i + 1] = 3.4 * g;
                rgb[i + 2] = 0.91 * r;
                rough = 89;
                metal = 226;
            } else {
                // Cool tempered steel. The rubbed high points are smoother
                // than the dark oxidised edges and the gaps between lames.
                const value = Math.min(180, g * 2.5);
                rgb[i] = 0.88 * value;
                rgb[i + 1] = 0.95 * value;
                rgb[i + 2] = 1.04 * value;
                rough = Math.max(104, 172 - g * 1.04);
                metal = Math.min(211, g * 6);
            }
            packed[i + 1] = rough;
            packed[i + 2] = metal;
            packed[i + 3] = 255;
        }
        ctx.putImageData(pixels, 0, 0);
        const map = new THREE.DataTexture(packed, w, h);
        map.flipY = source.flipY;
        map.wrapS = source.wrapS;
        map.wrapT = source.wrapT;
        map.generateMipmaps = true;
        map.needsUpdate = true;
        finishes.set(source, map);
    });
    const finish = finishes.get(source);
    if (finish) {
        mat.roughnessMap = mat.metalnessMap = finish;
        mat.roughness = mat.metalness = 1;
    }
    mat.envMapIntensity = 1.05;
}

// Dimensions below are millimetres in the Paladin's bind pose. +Z is forward.
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const mix = THREE.MathUtils.lerp;
const pi = Math.PI;
const stud = new THREE.SphereGeometry(1, 8, 5);
const smallStud = new THREE.SphereGeometry(1, 6, 3);
function rivet(set, mat, point, radius = 4) {
    set.prim(radius <= 5 ? smallStud : stud, mat, point, undefined, [radius, radius, radius]);
}

function closeHelm(tube, { steel, shade, brass, lining, crimson }) {
    const helm = new PlateSet(tube);
    // Round skull with a swept nape. The brow dips towards the bridge.
    const skull = (t, u, out) => {
        const a = (u - 0.5) * 2 * pi, c = Math.cos(a);
        const angle = 0.01 + t * (1.57 + 1.08 * Math.max(0, -c));
        const s = Math.sin(angle);
        return out.set(96 * s * Math.sin(a), 1638 + 111 * Math.cos(angle) - 7 * t * c ** 8,
            -23 + 124 * s * c - 45 * t ** 5 * Math.max(0, -c));
    };
    helm.add(surface(skull, 16, 48, { closed: true, uRep: 3 }), steel);
    helm.edge(skull, 1, 3.3, brass, 56);
    // A raised medial comb, tapering down to the brow.
    const comb = (t, u, out) => {
        const a = mix(-1.45, 1.56, t), x = 2 * u - 1;
        const h = (1 - Math.abs(x)) * (5 + 14 * Math.sin(pi * t));
        return out.set(x * 10, 1638 + (110 + h) * Math.cos(a), -23 + (123 + h) * Math.sin(a));
    };
    helm.add(surface(comb, 26, 4), shade).edge(comb, 0.5, 2.3, brass, 28, true);

    // The lower shell wraps the jaw. The dark inner face sits behind the
    // narrow sight and actual openings in the two halves of the visor.
    const jaw = (t, u, out) => {
        const a = (u - 0.5) * 2 * pi, c = Math.cos(a);
        return out.set((93 - 12 * t * t) * Math.sin(a), mix(1640, 1513 + 13 * c, t),
            -21 + (121 - 19 * t * t) * c);
    };
    helm.add(surface(jaw, 8, 40, { closed: true }), shade);
    helm.edge(jaw, 1, 3, brass);
    const visor = (t, u, out) => {
        const a = u * 1.61, c = Math.cos(a);
        const keel = (1 - Math.abs(u)) ** 3;
        const peak = Math.sin(pi * t) * 16;
        return out.set((101 - 14 * t * t) * Math.sin(a),
            mix(1617 + 5 * c - 10 * keel, 1530 + 54 * u * u, t),
            -22 + (133 - 22 * t * t + peak) * c + (22 + peak) * keel);
    };
    const patch = (t0, t1, u0, u1, inset = 0) => (t, u, out) => {
        visor(mix(t0, t1, t), mix(u0, u1, u), out);
        out.z -= inset;
        return out;
    };
    helm.add(surface(patch(-0.28, 0.9, -0.75, 0.75, 24), 10, 32), lining);
    for (const side of [-1, 1]) {
        const strip = (t0, t1, u0, u1, rows, cols) =>
            helm.add(surface(patch(t0, t1, side * u0, side * u1), rows, cols), steel);
        strip(0, 0.22, 0, 1, 3, 32);
        strip(0.65, 1, 0, 1, 5, 32);
        for (let i = 0; i < 6; i++) {
            const start = i === 0 ? 0 : i * 0.093 + 0.038;
            const end = i === 5 ? 1 : (i + 1) * 0.093;
            strip(0.22, 0.65, start, end, 6, i === 5 ? 16 : 3);
        }
        const hinge = V(side * 100, 1603, -14);
        helm.prim(stud, brass, hinge, undefined, [9, 17, 17]);
        rivet(helm, shade, V(side * 108, 1603, -14), 7);
        for (const u of [0.23, 0.53, 0.77]) rivet(helm, brass, visor(0.89, side * u, V()), 3.1);
    }
    helm.edge(visor, 0, 2.6, brass).edge(visor, 1, 2.5, shade);
    helm.edge(visor, 0, 2.1, brass, 14, true);

    // A short bound horsehair plume. Taper the locks separately so their
    // tips break up the silhouette even under the distant gameplay camera.
    helm.prim(new THREE.CylinderGeometry(14, 18, 32, 12), brass, V(0, 1756, -49), [-0.38, 0, 0]);
    for (let i = 0; i < 19; i++) {
        const x = Math.sin(i * 2.4), y = Math.cos(i * 2.4);
        const reach = 217 + 28 * Math.sin(i * 7);
        helm.bar([V(0, 1766, -53), V(18 * x, 1810 + 14 * y, -89),
            V(21 * x, 1815 + 21 * y, -148), V(19 * x, 1784 + 25 * y, -193),
            V(15 * x, 1730 + 38 * y, -reach)], t => 0.3 + (1 - t) * (6 + 13 * Math.sin(pi * t)), crimson, 5);
    }
    return helm;
}

function shoulder(tube, { steel, shade, brass }) {
    const set = new PlateSet(tube);
    // The apex leans out over the arm in bind pose. Each successive lame
    // tucks under the one above and leaves room on the inside for the neck.
    const shell = (start, end, radius, arc) => (t, u, out) => {
        const a = (u - 0.5) * arc;
        const theta = mix(start, end, t) + 0.12 * Math.cos(a) * t;
        const tuck = arc < 2 * pi ? 36 * (2 * u - 1) ** 6 : 0;
        const r = radius + Math.sin(theta) ** 2 * 3 * Math.cos(8 * a) - tuck;
        const x = Math.sin(theta) * Math.cos(a), y = Math.cos(theta);
        return out.set(208 + r * (0.968 * x + 0.25 * y), 1443 + r * (0.968 * y - 0.25 * x),
            -41 + 1.06 * r * Math.sin(theta) * Math.sin(a));
    };
    // Recessed backing closes the open ends of the lames as the arm lifts.
    set.prim(new THREE.SphereGeometry(1, 20, 12), shade, V(208, 1443, -41), undefined, [117, 115, 123]);
    const dome = shell(0.01, 1.18, 136, pi * 2);
    set.add(surface(dome, 12, 60, { closed: true, uRep: 3 }), steel);
    set.edge(dome, 1, 5, brass, 60);
    set.edge(dome, 0.92, 2.5, shade, 60);
    set.edge(dome, 0.21, 2.5, brass, 30);
    set.prim(stud, shade, dome(0, 0.5, V()), [0, 0, -0.25], [33, 9, 33]);
    rivet(set, brass, V(244, 1582, -41), 10);
    for (let i = 0; i < 12; i++) rivet(set, brass, dome(0.86, i / 12, V()), 4.5);
    for (let i = 0; i < 2; i++) {
        const lame = shell(1.1 + i * 0.27, 1.48 + i * 0.27, 132 - 6 * i, 4.25);
        set.add(surface(lame, 4, 36, { uRep: 2, vRep: 0.4 }), i ? steel : shade);
        set.edge(lame, 1, 3.5, i ? brass : steel);
        for (const u of [0.09, 0.91]) rivet(set, brass, lame(0.66, u, V()));
    }
    return set;
}

function breastplate(tube, { steel, shade, brass, mail }) {
    const set = new PlateSet(tube);
    const collar = (t, u, out) => {
        const a = 2 * pi * u;
        return out.set((65 + 37 * t) * Math.sin(a), 1546 - 96 * t, -33 + (81 + 32 * t) * Math.cos(a));
    };
    set.add(surface(collar, 4, 32, { closed: true, uRep: 9, vRep: 1.8 }), mail);
    // Section height, width to armpit, depth at the sternum and side.
    const sections = [
        [1130, 143, 118, 16], [1190, 158, 144, 25], [1240, 172, 158, 32],
        [1300, 186, 165, 44], [1350, 185, 155, 54], [1400, 167, 122, 63],
        [1450, 151, 93, 58],
    ];
    const plate = (t, u, out) => {
        const a = (u - 0.5) * pi, x = Math.sin(a), c = Math.cos(a);
        const y = mix(1440 - 85 * c ** 4, 1140 + 58 * x * x, t);
        const [w, mid, edge] = lookup(sections, y);
        const keel = 11 * (1 - Math.abs(x)) ** 6;
        const flute = 5 * Math.sin(pi * t) * Math.cos(16 * a) * c;
        return out.set(x * w, y, mix(edge, mid, c) + keel + flute - 44 * x ** 12);
    };
    set.add(surface(plate, 16, 64, { uRep: 2 }), steel);
    set.edge(plate, 0, 5, brass, 48).edge(plate, 1, 4, shade, 48);
    for (const side of [-1, 1]) {
        for (const u of [0.12, 0.21, 0.31]) rivet(set, brass, plate(0.06, 0.5 + side * u, V()));
        set.edge(plate, side < 0 ? 0 : 1, 4, shade, 18, true);
    }
    // Embossed portcullis on a dark, gilt-edged roundel.
    set.prim(new THREE.CylinderGeometry(43, 43, 13, 32), shade, V(0, 1290, 174), [pi / 2, 0, 0]);
    set.prim(new THREE.TorusGeometry(42, 4, 6, 36), brass, V(0, 1290, 181));
    for (let i = -2; i <= 2; i++) {
        const x = i * 11;
        set.bar([V(x, 1264 + i * i * 2, 182), V(x, 1319 - i * i * 3, 182)], 2.5, brass);
    }
    for (const y of [1281, 1296, 1309]) set.bar([V(-26, y, 183), V(26, y, 183)], 2.4, brass);
    return set;
}

function belt(tube, { leather, brass }) {
    const set = new PlateSet(tube);
    const strap = (t, u, out) => {
        const a = (u - 0.5) * pi * 2;
        const inset = t === 0 || t === 1 ? 11 : 0;
        return out.set((155 - inset) * Math.sin(a), 1103 - 52 * t - 13 * Math.cos(a), (123 - inset) * Math.cos(a));
    };
    set.add(surface(strap, 10, 48, { closed: true, uRep: 5 }), leather);
    for (const t of [0.1, 0.9]) set.edge(strap, t, 3, leather, 48);
    for (let i = 1; i <= 7; i++) {
        for (const sign of [-1, 1]) rivet(set, brass, strap(0.5, 0.5 + sign * i / 16, V()), 5);
    }
    const frame = [V(-37, 1087, 121), V(37, 1087, 121), V(37, 1041, 121), V(-37, 1041, 121)];
    frame.forEach((a, i) => set.bar([a, frame[(i + 1) % 4]], 6, brass, 8));
    set.bar([V(-37, 1064, 126), V(14, 1064, 126)], 4, brass);
    return set;
}

// A tile of uneven polish for the new plates, over the common brushed grain.
// Layer periodic noise at different scales so that it wraps around the dome.
let patina;
function wornSteel(base) {
    if (patina) return patina;
    const tile = document.createElement('canvas');
    tile.width = tile.height = 256;
    const ctx = tile.getContext('2d');
    ctx.drawImage(base.image, 0, 0);
    const pixels = ctx.getImageData(0, 0, 256, 256);
    let seed = 137;
    for (let n = 4; n <= 256; n *= 2) {
        const grid = Float32Array.from({ length: n * n }, () => {
            seed = seed * 16807 % 2147483647;
            return (seed / 2147483647 - 0.5) * 19;
        });
        const sample = (x, y) => grid[(y % n) * n + x % n];
        for (let i = 0; i < 256 * 256; i++) {
            const u = (i % 256) * n / 256, v = Math.floor(i / 256) * n / 256;
            const x = Math.floor(u), y = Math.floor(v);
            const top = mix(sample(x, y), sample(x + 1, y), u - x);
            const bottom = mix(sample(x, y + 1), sample(x + 1, y + 1), u - x);
            const delta = mix(top, bottom, v - y);
            for (let c = 0; c < 3; c++) pixels.data[i * 4 + c] += delta;
        }
    }
    ctx.putImageData(pixels, 0, 0);
    patina = new THREE.CanvasTexture(tile);
    patina.wrapS = patina.wrapT = THREE.RepeatWrapping;
    patina.colorSpace = THREE.SRGBColorSpace;
    patina.anisotropy = 8;
    return patina;
}

export function forgeGatewarden(body, bones, buildTube) {
    // Straight bars need only two end rings. Keep the full curve sampling
    // along rolled plate edges, with fewer sides around the narrow wire.
    const tube = (points, radius, mat, steps, sides) =>
        buildTube(points, radius, mat, points.length === 2 ? 1 : steps, Math.min(sides, 5));
    const skel = body.skeleton;
    const indices = new Map();
    for (const name of ['head', 'spine2', 'spine', 'leftarm', 'leftshoulder', 'rightarm', 'rightshoulder']) {
        const i = skel.bones.indexOf(bones.get(name));
        if (i < 0) return null;
        indices.set(name, i);
    }
    const { plateMap, plateBump, mailMap, mailBump } = harnessTextures();
    const metal = (color, roughness) => new THREE.MeshStandardMaterial({
        color, roughness, metalness: 0.9, envMapIntensity: 1.1, side: THREE.DoubleSide,
        map: wornSteel(plateMap), bumpMap: plateBump, bumpScale: 0.014, roughnessMap: plateBump,
    });
    const mats = {
        // The brushed bump map averages half grey, halving these roughness values.
        steel: metal(0x9ca8b4, 0.96),
        shade: metal(0x56606b, 1),
        brass: metal(0xf2b662, 0.76),
        mail: new THREE.MeshStandardMaterial({ color: 0x959da8, map: mailMap, bumpMap: mailBump, bumpScale: 0.035, metalness: 0.8, roughness: 0.6 }),
        lining: new THREE.MeshStandardMaterial({ color: 0x080708, roughness: 1, side: THREE.DoubleSide }),
        crimson: new THREE.MeshStandardMaterial({ color: 0x8d1218, roughness: 0.8 }),
        leather: new THREE.MeshStandardMaterial({ color: 0x381e14, roughness: 0.69, bumpMap: plateBump, bumpScale: 0.018 }),
    };
    const fit = (name, group, parent = bones.get(name), pre = null) => {
        // The plates cast the silhouette. Their inlay and lining are already
        // backed by solid geometry, so omit those batches from the shadow map.
        for (const mesh of group.children) {
            if (mesh.material === mats.brass || mesh.material === mats.lining) mesh.castShadow = false;
        }
        const matrix = skel.boneInverses[indices.get(name)].clone().scale(V(0.001, 0.001, 0.001));
        if (pre) matrix.premultiply(pre);
        matrix.decompose(group.position, group.quaternion, group.scale);
        parent.add(group);
    };
    fit('head', closeHelm(tube, mats).build());
    fit('spine2', breastplate(tube, mats).build());
    fit('spine', belt(tube, mats).build());
    const pauldron = shoulder(tube, mats);
    for (const side of ['left', 'right']) {
        const { pivot, pre } = shoulderPivot(skel, indices, side);
        fit(side + 'shoulder', pauldron.build(side === 'right'), pivot, pre);
    }
    return [mats.steel, mats.shade, mats.brass, mats.mail];
}
