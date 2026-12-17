import * as THREE from 'three';
import { applyAtmosphereUniforms } from './render/pipeline.js';
import { makeFlame } from './fireFx.js';

/**
 * Ziklag, the home the whole game is about: the tents of David's people around their well and
 * their square, stone houses behind, and the hills the raiders come over. The opening shows it
 * twice, on its last quiet morning and three days later. Both are built from the one plan below,
 * so every tent the player saw standing is the same tent they find burnt.
 *
 * World axes: the square is at the origin, the road through it runs along x, and everything stands
 * behind it (negative z) because the ground is only built away from the camera.
 *
 * A tent is its own cloth and its own poles rather than merged scenery: the fire eats the cloth
 * from where the torch touched it, the poles go black, and the big one comes down.
 */

/** The tents. `long` ones are goat hair on rows of poles, open in front; `bell` ones are linen round one pole. */
const TENTS = [
    { name: 'david', kind: 'long', x: 5.5, z: -8.5, w: 7.8, d: 4.6, h: 3.15, yaw: -0.14, cloth: 'royal', curtain: 1 },
    { kind: 'long', x: -11.2, z: -9.0, w: 6.6, d: 4.0, h: 2.65, yaw: 0.36, cloth: 'goat', curtain: -1 },
    { kind: 'bell', x: 12.3, z: -6.9, r: 2.2, h: 3.35, yaw: -0.5, cloth: 'linen' },
    { kind: 'bell', x: -16.6, z: -6.3, r: 2.2, h: 3.3, yaw: 0.6, cloth: 'ochre' },
    { kind: 'bell', x: 9.9, z: -14.8, r: 2.5, h: 3.6, yaw: -0.25, cloth: 'ochre' },
    { kind: 'long', x: 16.6, z: -11.6, w: 6.2, d: 3.8, h: 2.6, yaw: -0.42, cloth: 'goat', curtain: 1 },
    { kind: 'bell', x: -8.6, z: -16.2, r: 2.4, h: 3.5, yaw: 0.2, cloth: 'linen' },
    { kind: 'bell', x: 2.6, z: -15.6, r: 2.2, h: 3.2, yaw: -0.1, cloth: 'madder' },
    { kind: 'bell', x: 19.6, z: -6.6, r: 2.1, h: 3.1, yaw: -0.6, cloth: 'madder' },
    { kind: 'long', x: -18.6, z: -13.4, w: 6.0, d: 3.7, h: 2.5, yaw: 0.46, cloth: 'goat', curtain: -1 },
    { kind: 'bell', x: -23.4, z: -8.4, r: 2.3, h: 3.4, yaw: 0.5, cloth: 'linen' },
    { kind: 'bell', x: 24.6, z: -10.8, r: 2.4, h: 3.5, yaw: -0.5, cloth: 'ochre' },
];

/** Flat-roofed houses behind the tents: x, z, width, depth, height. The gap between them is the road to the hills. */
const HOUSES = [
    [-28.5, -23.5, 6.5, 5.2, 3.3], [-20.6, -25.5, 5.6, 5.0, 4.3], [-13.4, -27.0, 5.0, 4.6, 3.2],
    [3.6, -25.6, 6.2, 5.0, 3.5], [10.8, -27.5, 5.0, 5.0, 4.9], [17.4, -24.6, 6.4, 5.2, 3.3], [25.6, -26.6, 6.0, 5.4, 4.2],
];

const WELL = { x: -5.9, z: -6.2 };
const HEARTH = { x: 0.9, z: -6.5 };
const LINE = { x0: 8.9, x1: 12.6, z: -4.75 };
const TREE = { x: 0.2, z: -11.8 };
/** The way down from the hills: what the riders gallop along. */
export const ROAD = [[-12, -62], [-10.5, -50], [-8.2, -38], [-5.6, -27], [-3.6, -18], [-2.6, -10], [-2.2, -4]];

/** Outline of a water jar: radius and height, foot to lip and a little way back down inside. */
export const JAR = [[0, 0], [0.085, 0], [0.1, 0.03], [0.165, 0.13], [0.205, 0.25], [0.2, 0.34], [0.155, 0.43], [0.09, 0.485], [0.072, 0.53], [0.08, 0.58], [0.105, 0.615], [0.09, 0.618], [0.06, 0.57], [0.055, 0.5]];

const CLOTHS = {
    royal: { ground: '#4a3426', band: '#8e2f25', light: '#dcc49a', dark: '#1f1714', through: 0.3 },
    goat: { ground: '#4d3c2f', band: '#7a4a2c', light: '#c3a67c', dark: '#261d17', through: 0.26 },
    linen: { ground: '#d8c6a2', band: '#8a5a3a', light: '#f0e4c8', dark: '#5c3a26', through: 0.2 },
    ochre: { ground: '#c29a5e', band: '#6f3a26', light: '#ecd5a2', dark: '#4a2c1c', through: 0.2 },
    madder: { ground: '#a5553c', band: '#e0c89a', light: '#f0dcb4', dark: '#4a1f18', through: 0.2 },
};

const { PI, sin, cos, abs, min, max, hypot } = Math;
const TAU = PI * 2;

// ---------------------------------------------------------------------------
// Cloth
// ---------------------------------------------------------------------------
/**
 * Hand-loomed tent cloth, two metres square: strips sewn edge to edge along the canvas' y axis,
 * some plain and some worked with the triangles and lozenges of desert weaving.
 */
function weave(kit, { ground, band, light, dark }, seed) {
    const S = 512;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const ctx = c.getContext('2d');
    const rnd = kit.mulberry32(seed);
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, S, S);
    const worked = (x, w, a, b) => {
        ctx.fillStyle = a;
        ctx.fillRect(x, 0, w, S);
        ctx.fillStyle = b;
        const step = S / 16;
        for (let i = 0; i < 16; i++) {
            const y = i * step;
            ctx.beginPath();
            if (i % 2) {
                ctx.moveTo(x + 2, y); ctx.lineTo(x + w - 2, y + step / 2); ctx.lineTo(x + 2, y + step);
            } else {
                ctx.moveTo(x + w / 2, y + 2); ctx.lineTo(x + w - 3, y + step / 2); ctx.lineTo(x + w / 2, y + step - 2); ctx.lineTo(x + 3, y + step / 2);
            }
            ctx.closePath();
            ctx.fill();
        }
    };
    const line = (x, w, col) => { ctx.fillStyle = col; ctx.fillRect(x, 0, w, S); };
    worked(40, 30, band, light);
    line(34, 5, dark); line(71, 5, dark);
    line(150, 12, light); line(170, 5, light);
    line(250, 26, band); line(246, 3, light); line(277, 3, light);
    line(352, 5, light); line(366, 12, light);
    line(440, 18, dark); line(462, 4, band);
    // Seams between the strips, then the thread itself.
    ctx.globalAlpha = 0.35;
    for (let x = 0; x < S; x += 102.4) line(x, 2, '#120c08');
    ctx.globalAlpha = 1;
    for (let i = 0; i < 5200; i++) {
        ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,245,225,0.05)' : 'rgba(10,6,4,0.085)';
        if (rnd() > 0.35) ctx.fillRect(rnd() * S, rnd() * S, 1, 5 + rnd() * 22);
        else ctx.fillRect(rnd() * S, rnd() * S, 3 + rnd() * 10, 1);
    }
    for (let i = 0; i < 18; i++) {
        const x = rnd() * S;
        const y = rnd() * S;
        const r = 30 + rnd() * 90;
        const g = ctx.createRadialGradient(x, y, 4, x, y, r);
        g.addColorStop(0, rnd() > 0.5 ? 'rgba(24,16,10,0.20)' : 'rgba(255,236,200,0.10)');
        g.addColorStop(1, 'rgba(24,16,10,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    return tex;
}

/** The banner before David's tent: a lyre in gold on deep blue. */
function lyreBanner() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 320;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#1d3350';
    ctx.fillRect(0, 0, 128, 320);
    ctx.strokeStyle = ctx.fillStyle = '#d7a94e';
    ctx.lineWidth = 6;
    ctx.strokeRect(9, 9, 110, 302);
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(64, 206);
    ctx.bezierCurveTo(22, 206, 34, 160, 34, 138);
    ctx.bezierCurveTo(34, 112, 14, 108, 24, 88);
    ctx.moveTo(64, 206);
    ctx.bezierCurveTo(106, 206, 94, 160, 94, 138);
    ctx.bezierCurveTo(94, 112, 114, 108, 104, 88);
    ctx.moveTo(26, 112);
    ctx.lineTo(102, 112);
    ctx.stroke();
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.moveTo(46 + i * 9, 114);
        ctx.lineTo(50 + i * 7, 196);
        ctx.stroke();
    }
    for (let i = 0; i < 4; i++) ctx.fillRect(22 + i * 24, 286, 12, 5);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

const TENT_PARS = /* glsl */ `
uniform float uBurn;   // how far the fire has eaten: 0 whole, 1 nothing left
uniform float uFall;   // 0 standing, 1 down
uniform vec2 uLean;    // the way it goes down, in the tent's own x and z
uniform vec4 uFrom;    // xyz: where it caught. w: how far the fire has to go from there
uniform float uRagged; // how uneven the burnt edge is, in metres
float tHash( vec3 p ) {
    p = fract( p * 0.3183099 + 0.1 );
    p *= 17.0;
    return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float tNoise( vec3 x ) {
    vec3 i = floor( x );
    vec3 f = fract( x );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix(
        mix( mix( tHash( i ), tHash( i + vec3( 1.0, 0.0, 0.0 ) ), f.x ), mix( tHash( i + vec3( 0.0, 1.0, 0.0 ) ), tHash( i + vec3( 1.0, 1.0, 0.0 ) ), f.x ), f.y ),
        mix( mix( tHash( i + vec3( 0.0, 0.0, 1.0 ) ), tHash( i + vec3( 1.0, 0.0, 1.0 ) ), f.x ), mix( tHash( i + vec3( 0.0, 1.0, 1.0 ) ), tHash( i + vec3( 1.0, 1.0, 1.0 ) ), f.x ), f.y ),
        f.z );
}
// How many metres the fire is past this thread. Ragged, because cloth burns along its folds.
float tPast( vec3 p ) {
    float n = tNoise( p * 1.7 ) * 0.6 + tNoise( p * 6.3 ) * 0.4;
    return uBurn * ( uFrom.w + 1.9 ) - distance( p, uFrom.xyz ) + ( n - 0.5 ) * uRagged;
}`;

const TENT_VERTEX = /* glsl */ `
#include <begin_vertex>
{
    #ifdef TENT_CLOTH
        vCloth = position;
        float tFire = step( 0.001, uBurn ) * smoothstep( -0.8, 1.2, uBurn * ( uFrom.w + 1.9 ) - distance( position, uFrom.xyz ) );
        float tGust = sin( uWindTime * 1.9 + position.x * 1.1 + position.z * 1.7 ) + 0.5 * sin( uWindTime * 3.7 + position.x * 2.3 );
        transformed += normal * tGust * aSlack * ( 0.016 + 0.05 * tFire );
        transformed.y -= aSlack * tFire * 0.5;
    #endif
    if ( uFall > 0.0 ) {
        float tAngle = uFall * 1.46;
        float tUp = max( transformed.y, 0.0 );
        transformed.xz += uLean * tUp * sin( tAngle );
        transformed.y = tUp * cos( tAngle ) + uFall * 0.2 * tNoise( position * 2.1 );
    }
}`;

/** Teach a material to burn away (`cloth`) and to go down with its tent. */
function burnable(material, uniforms, cloth, glow) {
    const depth = material.isMeshDepthMaterial;
    if (cloth) material.defines = { ...material.defines, TENT_CLOTH: 1 };
    material.onBeforeCompile = (shader) => {
        applyAtmosphereUniforms(shader);
        Object.assign(shader.uniforms, uniforms);
        const own = cloth ? '\nuniform float uWindTime;\nattribute float aSlack;\nvarying vec3 vCloth;' : '';
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\n${TENT_PARS}${own}`)
            .replace('#include <begin_vertex>', TENT_VERTEX);
        if (!cloth) return;
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\n${TENT_PARS}\nuniform float uWindTime;\nuniform float uGlow;\nuniform float uThrough;\nvarying vec3 vCloth;`)
            .replace('#include <map_fragment>', /* glsl */ `
#include <map_fragment>
float tRim = 0.0;
if ( uBurn > 0.0 ) {
    float tp = tPast( vCloth );
    if ( tp > 1.0 ) discard;
    diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.07, 0.058, 0.05 ), smoothstep( -1.0, 0.3, tp ) );
    tRim = smoothstep( 0.3, 1.0, tp );
}`);
        if (depth) return;
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <emissivemap_fragment>', /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += vec3( 1.0, 0.3, 0.05 ) * ( uGlow * tRim * tRim * ( 0.55 + 0.75 * tNoise( vCloth * 9.0 + uWindTime * 2.4 ) ) );`)
            // Sun behind thin cloth lights it up from inside.
            .replace('#include <lights_fragment_end>', /* glsl */ `
#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
    reflectedLight.directDiffuse += directionalLights[ 0 ].color * diffuseColor.rgb * ( uThrough * max( dot( - normal, directionalLights[ 0 ].direction ), 0.0 ) );
#endif`);
    };
    const key = `tent-${cloth ? 'cloth' : 'pole'}-${depth ? 'depth' : glow ? 'lit' : 'lit'}`;
    material.customProgramCacheKey = () => key;
    return material;
}

// ---------------------------------------------------------------------------
// Tent shapes: cloth as {position, uv, slack, color}, poles as a list of geometries
// ---------------------------------------------------------------------------
/** A grid of points from `at(i, j)`, which returns [x, y, z, u, v, slack, shade]. */
function sheet(cols, rows, at) {
    const pos = [];
    const uv = [];
    const slack = [];
    const col = [];
    const idx = [];
    for (let j = 0; j <= rows; j++) {
        for (let i = 0; i <= cols; i++) {
            const [x, y, z, u, v, s, k] = at(i, j);
            pos.push(x, y, z);
            uv.push(u, v);
            slack.push(s);
            col.push(k, k, k);
        }
    }
    for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
            const a = j * (cols + 1) + i;
            const b = a + cols + 1;
            idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
    }
    return { pos, uv, slack, col, idx };
}

function joinSheets(parts) {
    const out = { pos: [], uv: [], slack: [], col: [], idx: [] };
    for (const p of parts) {
        const base = out.pos.length / 3;
        for (const k of ['pos', 'uv', 'slack', 'col']) for (const v of p[k]) out[k].push(v);
        for (const i of p.idx) out.idx.push(i + base);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
    geo.setAttribute('aSlack', new THREE.Float32BufferAttribute(out.slack, 1));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(out.col, 3));
    geo.setIndex(out.idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geo.boundingSphere.radius *= 1.5; // it may come down sideways
    return geo;
}

const stick = (kit, a, b, r0, r1 = r0, sides = 6) => {
    const d = b.clone().sub(a);
    const len = d.length();
    const geo = new THREE.CylinderGeometry(r1, r0, len, sides);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.multiplyScalar(1 / len));
    return kit.prep(geo, new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)), 1.1);
};

/** The black tent of the desert: a long cloth slung over three rows of poles, closed at the back and the ends. */
function longTent(kit, def, seed) {
    const { fbm, smooth, lerp, V3 } = kit;
    const { w, d, h } = def;
    const spans = Math.round(w / 2.1);
    const hf = h * 0.78;
    const hb = h * 0.55;
    const eave = 0.42; // how far the front edge reaches past its poles
    const roof = (x, z) => {
        const tx = (x / w + 0.5) * spans;
        const fx = tx - Math.floor(min(tx, spans - 1e-4));
        const sx = 1 - Math.pow(abs(2 * fx - 1), 1.7);
        const tz = (z / d + 0.5) * 2;
        const back = tz < 1;
        const fz = kit.clamp01(back ? tz : tz - 1);
        const sz = 1 - Math.pow(abs(2 * fz - 1), 1.7);
        const ends = 1 - 0.1 * smooth(spans / 2 - 0.9, spans / 2, abs(tx - spans / 2));
        const line = (back ? lerp(hb, h, fz) : lerp(h, hf, min(1, tz - 1))) * ends;
        return [line - h * (0.1 * sx * (0.55 + 0.45 * sz) + 0.05 * sz) + (fbm(x * 1.4 + seed, z * 1.4, seed, 3) - 0.5) * 0.09, max(sx, sz * 0.7)];
    };
    const WALL = 5;
    const ROOF_X = spans * 8;
    const ROOF_Z = 16;
    // One sheet: up the left end, over the roof and down the right; up the back and out to the front edge.
    const body = sheet(ROOF_X + WALL * 2, WALL + ROOF_Z + 2, (i, j) => {
        let x;
        let wu = 1;
        let alongX;
        if (i < WALL) { wu = i / WALL; x = -w / 2 - (1 - wu) * 0.45; alongX = -(1 - wu) * h * 0.8; } else if (i > WALL + ROOF_X) { wu = (ROOF_X + WALL * 2 - i) / WALL; x = w / 2 + (1 - wu) * 0.45; alongX = w + (1 - wu) * h * 0.8; } else { x = -w / 2 + ((i - WALL) / ROOF_X) * w; alongX = x + w / 2; }
        let z;
        let wv = 1;
        let hang = 0;
        let alongZ;
        if (j < WALL) { wv = j / WALL; z = -d / 2 - (1 - wv) * 0.4; alongZ = -(1 - wv) * hb; } else if (j <= WALL + ROOF_Z) { z = -d / 2 + ((j - WALL) / ROOF_Z) * (d + eave); alongZ = z + d / 2; } else { hang = j - WALL - ROOF_Z; z = d / 2 + eave + 0.03 * hang; alongZ = d + eave + hang * 0.13; }
        const cx = max(-w / 2, min(w / 2, x));
        const [top, loose] = roof(cx, min(z, d / 2 + eave));
        const up = min(wu, wv);
        // Walls hang in folds that die out toward the roof.
        const fold = (1 - up) * 0.09 * sin(alongX * 5.1 + alongZ * 4.3 + seed);
        const scallop = hang * (0.12 + 0.05 * abs(sin(alongX * 4.2)));
        const y = (top - (z > d / 2 ? (z - d / 2) * 0.3 : 0)) * up - scallop;
        const shade = (0.5 + 0.5 * smooth(0, 1.3, y)) * (0.94 + 0.12 * fbm(x * 2, z * 2, seed + 5, 2));
        return [x + (wu < 1 ? fold : 0), max(0.01, y), z + (wv < 1 ? fold : 0), alongZ / 2, alongX / 2, loose * up, shade];
    });
    const parts = [body];
    // A curtain closes one bay of the open front.
    if (def.curtain) {
        const bay = w / spans;
        const x0 = def.curtain > 0 ? w / 2 - bay : -w / 2;
        parts.push(sheet(22, 8, (i, j) => {
            const u = i / 22;
            const v = j / 8;
            const x = x0 + u * bay;
            const [top] = roof(x, d / 2);
            const pulled = def.curtain > 0 ? u : 1 - u; // gathered toward the open side
            const fold = sin(u * 34 + seed) * 0.07 * (0.35 + 0.65 * (1 - v));
            const y = top * v * 0.97;
            return [x, max(0.02, y), d / 2 + fold + 0.03, (1 - v) * top * 0.5 + 0.1, u * bay * 0.5, 0.35 * (1 - v) * pulled, (0.55 + 0.45 * v) * (0.82 + 0.18 * cos(u * 34 + seed))];
        }));
    }
    const poles = [];
    const ropes = [];
    for (let i = 0; i <= spans; i++) {
        const x = -w / 2 + (i / spans) * w;
        const end = i === 0 || i === spans;
        for (const [z, y] of [[-d / 2, hb], [0, h], [d / 2, hf]]) {
            const [top] = roof(x, z);
            const lean = (fbm(i * 3.1, z, seed, 2) - 0.5) * 0.16;
            poles.push(stick(kit, V3(x + lean, -0.1, z * 1.01), V3(x, (y ? top : y) + (z === 0 ? 0.16 : 0.07), z), 0.05, 0.038));
        }
        for (const s of [-1, 1]) {
            const z = s * d / 2;
            const [top] = roof(x, z);
            ropes.push(stick(kit, V3(x, top, z), V3(x * 1.06, 0.04, z + s * 1.75), 0.014, 0.014, 4));
            poles.push(stick(kit, V3(x * 1.06, -0.12, z + s * 1.66), V3(x * 1.065, 0.2, z + s * 1.84), 0.03, 0.024, 5));
            if (end) {
                const sx = x > 0 ? 1 : -1;
                const [side] = roof(x, 0);
                if (s > 0) ropes.push(stick(kit, V3(x, side, 0), V3(x + sx * 1.9, 0.04, 0.1), 0.014, 0.014, 4));
            }
        }
    }
    // Where flames stand: along the front edge, the ridge and the ends.
    const spots = [];
    for (let i = 0; i < 4; i++) spots.push(V3(-w * 0.4 + i * w * 0.265, hf * 0.86, d * 0.36));
    for (let i = 0; i < 3; i++) spots.push(V3(-w * 0.3 + i * w * 0.3, h * 0.9, -d * 0.05));
    return { cloth: joinSheets(parts), poles, ropes, spots, from: V3(-w * 0.36, hf * 0.95, d * 0.5), reach: hypot(w * 0.86, d, h * 0.4) };
}

/** A round tent: one pole, a straight wall, a steep roof drawn down between its ribs, the door tied back. */
function bellTent(kit, def, seed) {
    const { fbm, smooth, lerp, V3 } = kit;
    const { r: R, h } = def;
    const ribs = 12;
    const COLS = ribs * 5;
    const wall = 0.72;
    const profile = [];
    for (let i = 0; i <= 3; i++) profile.push([lerp(R, R * 0.965, i / 3), lerp(0, wall, i / 3), i / 3 * wall]);
    const ROOF = 10;
    for (let i = 0; i <= ROOF; i++) {
        const t = i / ROOF;
        profile.push([lerp(R * 1.07, 0.07, Math.pow(t, 0.92)), lerp(wall - 0.07, h, t) , wall + t * hypot(R, h - wall)]);
    }
    const body = sheet(COLS, profile.length - 1, (i, j) => {
        const [pr, y, along] = profile[j];
        const t = y / h;
        const door = 0.4 * (1 - smooth(0, 0.62, t));
        const a = lerp(door, TAU - door, i / COLS); // 0 is the front
        const rib = abs(sin(a * ribs / 2));
        const sag = y > wall - 0.1 ? 0.085 * sin(t * PI) * rib : 0.03 * rib;
        const rr = pr * (1 - sag) + (fbm(a * 2.2 + seed, y * 1.7, seed, 2) - 0.5) * 0.07;
        // The door flaps are tied back, so the cloth gathers beside the opening.
        const near = smooth(door + 0.34, door, min(a, TAU - a)) * (door > 0.01 ? 1 : 0);
        const out = near * 0.14;
        const shade = (0.52 + 0.48 * smooth(0, 1.3, y)) * (0.9 + 0.14 * (1 - rib));
        const eave = j === 4 ? 0.04 * abs(sin(a * ribs)) : 0;
        return [sin(a) * (rr + out), max(0.01, y - eave), cos(a) * (rr + out), (a / TAU) * ribs * 0.5, along / 2, (0.35 + 0.65 * rib) * sin(min(1, t * 1.15) * PI), shade];
    });
    const poles = [stick(kit, V3(0, -0.1, 0), V3(0.03, h + 0.42, 0), 0.06, 0.04)];
    poles.push(stick(kit, V3(0.03, h + 0.4, 0), V3(0.03, h + 0.56, 0), 0.07, 0.02, 8));
    const ropes = [];
    for (let i = 0; i < ribs; i++) {
        const a = (i + 0.5) / ribs * TAU;
        const dir = V3(sin(a), 0, cos(a));
        poles.push(stick(kit, dir.clone().multiplyScalar(R * 0.96).setY(-0.1), dir.clone().multiplyScalar(R * 0.96).setY(wall), 0.032, 0.028, 5));
        if (i % 2) continue;
        ropes.push(stick(kit, dir.clone().multiplyScalar(R * 1.05).setY(wall - 0.04), dir.clone().multiplyScalar(R * 1.62).setY(0.03), 0.012, 0.012, 4));
        poles.push(stick(kit, dir.clone().multiplyScalar(R * 1.59).setY(-0.1), dir.clone().multiplyScalar(R * 1.65).setY(0.18), 0.028, 0.022, 5));
    }
    const spots = [V3(0, h * 0.86, 0.1), V3(-R * 0.55, h * 0.45, R * 0.6), V3(R * 0.5, h * 0.42, R * 0.62), V3(0.05, h * 0.5, R * 0.7), V3(-R * 0.1, h * 0.62, -R * 0.35)];
    return { cloth: joinSheets([body]), poles, ropes, spots, from: V3(-R * 0.75, wall + 0.2, R * 0.72), reach: hypot(R * 1.75, h * 0.75) };
}

// ---------------------------------------------------------------------------
// The village
// ---------------------------------------------------------------------------
/** `count` particles of the world's own kinds, each with a moment it starts and a moment it dies down. */
class GatedParticles {
    constructor(v, define, blending, data, gates, uniforms) {
        const { world, kit } = v;
        const count = data.length / 7;
        const base = new THREE.PlaneGeometry(1, 1);
        const geo = new THREE.InstancedBufferGeometry();
        geo.index = base.index;
        geo.setAttribute('position', base.attributes.position);
        geo.setAttribute('uv', base.attributes.uv);
        const origin = new Float32Array(count * 3);
        const rest = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) {
            origin.set(data.slice(i * 7, i * 7 + 3), i * 3);
            rest.set(data.slice(i * 7 + 3, i * 7 + 7), i * 4);
        }
        geo.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(origin, 3));
        geo.setAttribute('aData', new THREE.InstancedBufferAttribute(rest, 4));
        this.gate = new THREE.InstancedBufferAttribute(new Float32Array(gates), 2);
        geo.setAttribute('aGate', this.gate);
        geo.instanceCount = count;
        const material = new THREE.ShaderMaterial({
            vertexShader: kit.PARTICLE_VERT
                .replace('void main() {', 'attribute vec2 aGate; // when it starts, when it dies down\nvoid main() {')
                .replace(/\}\s*$/, `
    float live = smoothstep( aGate.x, aGate.x + 1.8, uTime ) * ( 1.0 - smoothstep( aGate.y, aGate.y + 7.0, uTime ) );
    vFade *= live;
    if ( live <= 0.0 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
}`),
            fragmentShader: kit.PARTICLE_FRAG,
            uniforms: {
                uTime: { value: 0 },
                uMap: { value: world.fireTex },
                uHaze: { value: world.scene.fog.color },
                uHazeK: { value: world.env.fog.density * 1.6 },
                ...uniforms,
            },
            defines: { [define]: 1 },
            transparent: true,
            depthWrite: false,
            blending,
            fog: false,
            toneMapped: false,
        });
        this.material = material;
        const mesh = new THREE.Mesh(geo, material);
        mesh.frustumCulled = false;
        mesh.renderOrder = define === 'SMOKE' ? 5 : 6;
        world.group.add(mesh);
        world.particleSystems.push(material);
        world.disposables.push(geo, material);
    }

    open(first, count, from, until) {
        for (let i = first; i < first + count; i++) this.gate.setXY(i, from + (i - first) * 0.12, until);
        this.gate.needsUpdate = true;
    }
}

/** Particles kept ready for each tent. */
const SMOKES = 10;
const SPARKS = 18;
const TONGUES = 9;

export class Village {
    /** Called by StageWorld3D.buildVillage, between its beginBuild and finishBuild. */
    constructor(world, kit, burnt) {
        this.world = world;
        this.kit = { ...kit, clamp01: (v) => max(0, min(1, v)) };
        this.burnt = burnt;
        this.tents = [];
        this.sources = [];
        this.well = kit.V3(WELL.x, 0, WELL.z);
        this.hearth = kit.V3(HEARTH.x, 0, HEARTH.z);
        this.line = LINE;
        this.ground();
        world.stdMaterials('large_sandstone_blocks', burnt ? 0xb39a86 : [1.5, 1.28, 0.98], { woodColor: burnt ? [1.2, 1.0, 0.9] : [2.1, 1.75, 1.4] });
        world.mat('canvas', () => world.flat(0xffffff, { side: THREE.DoubleSide, roughness: 1 }));
        world.mat('clay', () => world.flat(0xffffff, { roughness: 0.86 }));
        world.mat('bark', () => world.pbr('bark_brown_02', { color: burnt ? [0.5, 0.42, 0.38] : [1.3, 1.12, 0.9], normalScale: 1.3 }));
        if (burnt) {
            world.mat('basalt', () => world.pbr('medieval_blocks_02', { color: [1.35, 1.21, 1.12], normalScale: 0.85 }));
            world.mat('burntBark', () => world.pbr('bark_brown_02', { color: [0.68, 0.55, 0.48], normalScale: 1.4 }));
        }
        this.cloths = {};
        Object.entries(CLOTHS).forEach(([name, c], i) => {
            this.cloths[name] = weave(this.kit, c, 400 + i);
            world.disposables.push(this.cloths[name]);
        });
        TENTS.forEach((def, i) => this.raise(def, i));
        this.houses();
        this.square();
        this.country();
        if (!burnt) this.fires();
    }

    // ---- Land ------------------------------------------------------------
    /** How far (x, z) lies from the road down from the hills. */
    offRoad(x, z) {
        let best = Infinity;
        for (let i = 0; i < ROAD.length - 1; i++) {
            const [ax, az] = ROAD[i];
            const [bx, bz] = ROAD[i + 1];
            const t = this.kit.clamp01(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2));
            best = min(best, hypot(x - lerpN(ax, bx, t), z - lerpN(az, bz, t)));
        }
        return best;
    }

    /** How far (x, z) lies outside the nearest tent: negative inside it. */
    offTents(x, z) {
        let best = Infinity;
        for (const t of TENTS) best = min(best, hypot(x - t.x, z - t.z) - (t.r ?? t.w * 0.5));
        return best;
    }

    ground() {
        const { world: w, kit, burnt } = this;
        const { fbm, ridged, smooth } = kit;
        const seed = w.seed;
        w.heightFn = (x, z) => {
            // Level where people live, rolling where the sheep go, then a long hill with the road over it.
            const out = max(smooth(26, 52, abs(x)) * 0.8, smooth(-27, -42, z)) * w.laneBlend(z);
            let h = (fbm(x * 0.045, z * 0.045, seed, 3) - 0.46) * 3.4 * out;
            const crest = (z + 51 + sin(x * 0.06) * 3) / 12;
            h += (4.4 + fbm(x * 0.035, 3.7, seed + 8, 2) * 2.4) * Math.exp(-crest * crest);
            // The mountains stand apart where the sun comes up, so the hill there is against the sky.
            const gap = 1 - 0.86 * Math.exp(-(((x + 18) / 26) ** 2));
            h += smooth(-74, -150, z) * (3 + ridged(x * 0.012, z * 0.013, seed + 5, 4) * 25 * gap);
            return h;
        };
        w.terrainMaterial.dispose();
        w.terrainMaterial = w.makeTerrainMaterial({ ...w.env.ground, laneInner: 4.2, laneOuter: 9.5, laneZ: -0.6, laneWobble: 3.2 });
        w.buildTerrain(w.x0, w.x1, (x, y, z) => {
            const worn = 1 - smooth(1.2, 3.6, this.offRoad(x, z));
            let k = 0.84 + 0.26 * fbm(x * 0.08, z * 0.08, seed + 3, 3) + 0.14 * worn;
            if (burnt) {
                k *= 1 - 0.72 * (1 - smooth(-0.8, 2.4, this.offTents(x, z) + (fbm(x * 0.5, z * 0.5, seed + 21, 2) - 0.5) * 2.4));
                return k;
            }
            // Green where the water runs off, straw everywhere else.
            const green = smooth(0.5, 0.72, fbm(x * 0.05 + 4, z * 0.05, seed + 12, 3)) * (1 - worn) * smooth(-3, -12, z);
            return [k * (1 - 0.16 * green), k * (1 + 0.03 * green), k * (1 - 0.22 * green)];
        });
        w.shadowCenterZ = -7;
    }

    country() {
        const { world: w, burnt } = this;
        const { fbm, lerp, smooth } = this.kit;
        const rng = w.rng;
        const seed = w.seed;
        const clear = (x, z, gap) => this.offTents(x, z) > gap && this.offRoad(x, z) > 1.6 + gap && hypot(x - WELL.x, z - WELL.z) > 1.8 && hypot(x - HEARTH.x, z - HEARTH.z) > 1.9;
        const inHouse = (x, z) => HOUSES.some(([hx, hz, hw, hd]) => abs(x - hx) < hw / 2 + 0.5 && abs(z - hz) < hd / 2 + 0.5);
        // Dry grass in drifts, thick where nobody walks: under the tent walls and out on the slopes.
        w.grassField(burnt ? 1500 : 9000, () => {
            const x = lerp(-40, 40, rng());
            const z = -4.1 - rng() ** 1.4 * 36;
            const off = this.offTents(x, z);
            if (off < -0.1 || !clear(x, z, -0.1) || inHouse(x, z)) return null;
            const drift = fbm(x * 0.17, z * 0.17, seed + 61, 3) + 0.12 * (1 - smooth(0, 0.8, off));
            return drift > (burnt ? 0.58 : 0.5) ? [x, z, 0.6 + 0.9 * smooth(0.5, 0.68, drift) + rng() * 0.3] : null;
        }, burnt
            ? { height: 0.3, colorA: 0x2c2620, colorB: 0x5a4c3a, amp: 0.05, blades: 6 }
            : { height: 0.4, colorA: 0x8f7f3e, colorB: 0xd8ba70, amp: 0.07, blades: 6, tip: 1.2, width: 0.016 });
        w.scatter(burnt ? 44 : 60, -44, 44, -5, -44, (x, z, y) => {
            if (!clear(x, z, 0.9) || inHouse(x, z)) return;
            const k = rng();
            if (k < 0.46) w.addModel('wild_rooibos_bush', x, y - 0.04, z, rng() * TAU, 0.7 + rng() * 0.8, { color: burnt ? 0x4c4238 : 0xc8c48a, shadow: z > -18 });
            else w.addModel(k < 0.75 ? 'namaqualand_boulders_01' : 'namaqualand_rocks_01', x, y - 0.05, z, rng() * TAU, 0.45 + rng() * 0.75, { color: burnt ? 0x8a7c70 : 0xd8c2a0 });
        });
        w.scatter(44, -80, 80, -33, -76, (x, z, y) => {
            if (this.offRoad(x, z) < 6) return;
            const s = 1.1 + rng() * 2.6;
            const id = rng() < 0.6 ? 'namaqualand_boulder_03' : 'namaqualand_boulder_02';
            w.addModel(id, x, y - 0.28 * s, z, rng() * TAU, s, { color: burnt ? 0x97867a : 0xd4bd9c });
        });
        for (const [x, z, s, id] of [[-31, -17, 3.0, 1], [31.5, -18, 3.2, 2], [-25, -31, 3.6, 2], [22, -34, 3.4, 1], [-40, -28, 3.6, 1], [41, -29, 3.4, 2]]) {
            if (burnt) { if (z > -29) w.burntTree(x, z, s * 1.6); } else w.addModel(`quiver_tree_0${id}`, x, w.heightFn(x, z) - 0.06, z, rng() * TAU, s, { color: 0xc6cfa0 });
        }
        this.terebinth(smooth);
    }

    /** The old tree in the middle of the village, whose shade everyone sits in. Three days later it is a black fork. */
    terebinth() {
        const { world: w, burnt } = this;
        const { V3 } = this.kit;
        if (burnt) {
            w.burntTree(TREE.x, TREE.z, 5.6);
            return;
        }
        const rng = w.rng;
        const y = w.heightFn(TREE.x, TREE.z);
        const at = (dx, h, dz) => V3(TREE.x + dx, y + h, TREE.z + dz);
        const fork = at(0.1, 1.75, 0.05);
        w.limb('bark', [at(-0.16, -0.3, 0), at(0.08, 0.45, 0.05), at(-0.1, 1.1, 0), fork], 0.5, 0.3, { radial: 12 });
        for (let i = 0; i < 6; i++) {
            const a = i / 6 * TAU + 0.5;
            w.limb('bark', [at(cos(a) * 0.1, 0.4, sin(a) * 0.1), at(cos(a) * 0.5, 0.08, sin(a) * 0.5), at(cos(a) * 1.1, -0.14, sin(a) * 1.1)], 0.2, 0.05, { radial: 7 });
        }
        const clumps = [];
        const boughs = 8;
        for (let i = 0; i < boughs; i++) {
            const a = (i + rng() * 0.5) / boughs * TAU;
            const len = 1.7 + rng() * 1.2;
            const rise = 1.2 + (i % 3) * 0.75 + rng() * 0.4;
            const bend = (k, up, side) => at(cos(a) * len * k - sin(a) * side, 1.75 + up, sin(a) * len * k * 0.85 + cos(a) * side);
            const wob = (rng() - 0.5) * 0.7;
            const tip = bend(1.25, 0.3 + rise, wob * 0.4);
            w.limb('bark', [at(0, 1.5, 0.02), bend(0.14, 0.45, wob * 0.2), bend(0.5, 0.3 + rise * 0.45, wob), bend(0.9, 0.25 + rise * 0.72, wob * 0.2), tip], 0.2, 0.025, { radial: 8 });
            w.limb('bark', [bend(0.5, 0.3 + rise * 0.45, wob), bend(0.7, 0.8 + rise * 0.6, wob - 0.5), bend(0.85, 1.35 + rise * 0.7, wob - 0.8)], 0.08, 0.015, { radial: 6 });
            for (let k = 0; k < 21; k++) {
                const b = rng() * TAU;
                const e = Math.asin(rng() * 2 - 1);
                const rr = 0.35 + rng() * 0.85;
                const p = V3(tip.x + cos(b) * cos(e) * rr * 1.35, tip.y + 0.12 + sin(e) * rr * 0.62, tip.z + sin(b) * cos(e) * rr * 1.1);
                // Tops catch the light, the underside is in its own shade.
                clumps.push({ x: p.x, y: p.y, z: p.z, s: 0.7 + rng() * 0.5, yaw: rng() * TAU, pitch: rng() * 0.9 - 0.45, roll: rng() * 0.8, tone: 0.42 + 0.62 * kitClamp((p.y - y - 2.3) / 2.6) + rng() * 0.2 });
            }
        }
        // More red than green in the dye: the leaf pictures are a forest's, and this is a dry country's oak.
        w.leafClumps(clumps, { color: new THREE.Color(0.92, 0.5, 0.62) });
    }

    // ---- Buildings -------------------------------------------------------
    houses() {
        const { world: w, burnt } = this;
        const { prep, trs, fbm, smooth } = this.kit;
        const soot = burnt ? w.sootTint(0.85) : null;
        for (const [x, z, sx, sz, h] of HOUSES) {
            if (burnt) {
                w.shell('stone', x, z, sx, sz, h * 0.92, { broken: 0.75, tint: soot });
                w.addSmokeColumn(x, 0.2, z, 2.4, 5, 1.4);
                continue;
            }
            const y = w.heightFn(x, z);
            const tint = (px, py, pz) => (0.66 + 0.34 * smooth(0, 1.6, py - y)) * (0.88 + 0.22 * fbm(px * 0.5 + pz * 0.3, py * 0.6, w.seed + 31, 2));
            const box = (bx, by, bz, ww, hh, dd, mat = 'stone', tile = 3.2, shade = tint) => w.addStatic(mat, prep(new THREE.BoxGeometry(ww, hh, dd), trs(bx, by, bz), tile, shade), x);
            box(x, y + h / 2 - 0.15, z, sx, h + 0.3, sz);
            for (const s of [-1, 1]) {
                box(x, y + h + 0.28, z + s * (sz / 2 - 0.14), sx + 0.06, 0.56, 0.3);
                box(x + s * (sx / 2 - 0.14), y + h + 0.28, z, 0.3, 0.56, sz + 0.06);
            }
            const front = z + sz / 2;
            const doorX = x + (w.rng() - 0.5) * sx * 0.4;
            box(doorX, y + 0.98, front + 0.01, 1.02, 1.96, 0.06, 'dark', 0, null);
            for (const s of [-1, 1]) box(doorX + s * 0.58, y + 1.02, front + 0.04, 0.16, 2.1, 0.16, 'wood', 1.4, null);
            box(doorX, y + 2.1, front + 0.05, 1.5, 0.2, 0.2, 'wood', 1.4, null);
            for (const s of [-1, 1]) {
                const wx = doorX + s * (1.3 + w.rng() * 0.5);
                if (abs(wx - x) > sx / 2 - 0.5) continue;
                box(wx, y + 1.75, front + 0.01, 0.46, 0.56, 0.06, 'dark', 0, null);
                box(wx, y + 2.1, front + 0.04, 0.72, 0.13, 0.14, 'wood', 1.4, null);
            }
            // Roof beams show along the front.
            for (let i = 0; i < Math.round(sx / 0.75); i++) {
                const bx = x - sx / 2 + 0.45 + i * 0.75;
                w.addStatic('wood', prep(new THREE.CylinderGeometry(0.07, 0.07, 0.42, 7).rotateX(PI / 2), trs(bx, y + h - 0.28, front + 0.12), 1.2), x);
            }
            // An awning of reeds on two poles, and jars on the roof.
            if (w.rng() < 0.75) {
                const ax = doorX;
                for (const s of [-1, 1]) w.addStatic('wood', prep(new THREE.CylinderGeometry(0.05, 0.06, 2.3, 6), trs(ax + s * 1.5, y + 1.1, front + 1.7), 1.2), x);
                w.addStatic('wood', prep(new THREE.BoxGeometry(3.5, 0.09, 2.0), trs(ax, y + 2.32, front + 0.95, 0, 1, 1, 1, 0.07), 1.2, () => 0.8), x);
            }
            for (let i = 0; i < 2; i++) this.jar(x + (w.rng() - 0.5) * sx * 0.7, front - 0.7 - w.rng(), 1.2 + w.rng() * 0.4, false, h);
        }
    }

    /** Everything between the tents: the well, the cooking fire, the washing, the family's things. */
    square() {
        const { world: w, burnt } = this;
        const { prep, trs, V3 } = this.kit;
        const rng = w.rng;
        this.wellHead();
        // Jars and baskets stand by every front, as many as a family needs.
        const JARS = [
            [-4.05, -5.4, 1.0], [-3.45, -5.75, 0.8], [-3.2, -6.5, 0.9], [8.55, -5.7, 1.15], [9.0, -6.15, 0.85], [2.5, -6.2, 0.9],
            [-14.0, -5.5, 1.0], [-13.6, -5.9, 0.75], [17.6, -5.1, 1.0], [14.6, -4.7, 0.8], [-7.7, -6.4, 0.8],
        ];
        for (const [x, z, k] of JARS) this.jar(x, z, k, burnt && rng() < 0.65);
        for (const [x, z, k] of [[-8.0, -5.35, 1.0], [2.2, -5.5, 0.9], [1.95, -6.9, 0.8], [-12.4, -4.9, 1.1], [18.2, -4.7, 1.0], [13.3, -5.0, 0.9]]) this.basket(x, z, k, burnt);
        for (const [id, x, z, k] of [['wooden_crate_02', 14.0, -5.3, 1.2], ['wine_barrel_01', 15.1, -4.9, 1.0], ['wooden_crate_02', -13.2, -4.9, 1.15]]) {
            w.addModel(id, x, 0, z, rng() * TAU, k, { color: burnt ? 0x5a4c42 : null });
        }
        if (burnt) {
            for (const [x, z, s] of [[2.4, -5.6, 0.5], [-9.4, -6.9, 0.62], [13.0, -6.2, 0.55], [8.9, -6.4, 0.4], [-16.2, -5.6, 0.55], [3.4, -13.6, 0.8], [-7.8, -13.8, 0.8], [18.6, -8.6, 0.7]]) w.burningTimber(x, z, s);
            w.wreckedCart(-13.6, -5.0);
            for (let i = 0; i < 46; i++) {
                const x = (rng() - 0.5) * 38;
                const z = rng() < 0.72 ? -4.1 - rng() * 3.2 : 4.5 + rng() * 1.5;
                w.block('char', x, z, 0.4 + rng() * 1.3, 0.08, 0.13, rng() * PI, { tile: 1.5, roll: (rng() - 0.5) * 0.2 });
            }
            for (let x = -34; x < 34; x += 4 + rng() * 5) w.mists.push(x, 0, -7 - rng() * 12, rng(), 1.8 + rng() * 2.4, 0.05, 2.0);
            return;
        }
        // Cooking fire: three legs, a chain and the family pot.
        w.bonfire(HEARTH.x, HEARTH.z, 0.62, 24);
        const top = V3(HEARTH.x, 1.75, HEARTH.z);
        for (let i = 0; i < 3; i++) {
            const a = i / 3 * TAU + 0.35;
            w.limb('wood', [V3(HEARTH.x + cos(a) * 0.82, 0, HEARTH.z + sin(a) * 0.82), V3(HEARTH.x + cos(a) * 0.4, 0.9, HEARTH.z + sin(a) * 0.4), top], 0.035, 0.028);
        }
        w.limb('iron', [top, V3(HEARTH.x, 1.5, HEARTH.z), V3(HEARTH.x, 1.18, HEARTH.z)], 0.012, 0.012);
        const pot = new THREE.LatheGeometry([[0, 0], [0.2, 0.02], [0.31, 0.14], [0.33, 0.28], [0.27, 0.4], [0.3, 0.46]].map(([r, h]) => new THREE.Vector2(r, h)), 18);
        w.addStatic('iron', prep(pot, trs(HEARTH.x, 0.74, HEARTH.z)), HEARTH.x);
        // Logs to sit on around it.
        for (const [x, z, yaw] of [[HEARTH.x - 1.45, HEARTH.z + 0.75, 0.9], [HEARTH.x + 1.55, HEARTH.z + 0.55, -0.8]]) {
            this.log(x, 0.17, z, yaw, 1.25, 0.18);
        }
        this.rug(5.3, -5.35, 3.0, 1.7, -0.14, '#7c2b22', '#d8b982', '#22304a');
        this.rug(-9.6, -5.75, 2.2, 1.3, 0.36, '#5a3a24', '#d8b982', '#7c2b22');
        // Before the first long tent a hand mill, and a mortar by the fire.
        w.addStatic('stone', prep(new THREE.CylinderGeometry(0.34, 0.38, 0.16, 16), trs(-8.6, 0.09, -4.95), 0.9), -8.6);
        w.addStatic('stone', prep(new THREE.CylinderGeometry(0.27, 0.27, 0.12, 16), trs(-8.6, 0.23, -4.95), 0.9), -8.6);
        this.washing();
        this.stores();
        this.bannersOfDavid();
    }

    /** The village well: a round kerb of cut stones, and a windlass with its rope and bucket (`this.bucket`). */
    wellHead() {
        const { world: w } = this;
        const { prep, trs, V3 } = this.kit;
        const { x, z } = WELL;
        const rng = w.rng;
        const tone = this.burnt ? 0.55 : 1;
        for (let course = 0; course < 4; course++) {
            const n = course === 3 ? 13 : 15;
            const r = course === 3 ? 1.08 : 1.02 - course * 0.015;
            for (let i = 0; i < n; i++) {
                const a = (i + 0.5 * (course % 2) + (rng() - 0.5) * 0.12) * TAU / n;
                const t = (0.72 + rng() * 0.42) * tone * (course === 0 ? 0.72 : 1);
                const long = TAU * r / n * 0.97;
                w.block('stone', x + sin(a) * r, z + cos(a) * r, long, course === 3 ? 0.16 : 0.235, course === 3 ? 0.46 : 0.34, a,
                    { lift: 0.225 * course + (course === 3 ? 0.03 : 0), tile: 1.7, tint: () => t });
            }
        }
        w.addStatic('dark', prep(new THREE.CircleGeometry(0.9, 20).rotateX(-PI / 2), trs(x, 0.42, z)), x);
        for (const s of [-1, 1]) {
            w.limb('wood', [V3(x + s * 1.2, -0.3, z), V3(x + s * 1.17, 1.1, z), V3(x + s * 1.14, 2.3, z)], 0.085, 0.07, { radial: 8 });
            w.limb('wood', [V3(x + s * 1.2, 0.4, z + 0.6), V3(x + s * 1.18, 0.95, z + 0.28), V3(x + s * 1.17, 1.4, z + 0.04)], 0.05, 0.045, { radial: 6 });
        }
        w.limb('wood', [V3(x - 1.34, 2.3, z), V3(x, 2.35, z), V3(x + 1.34, 2.3, z)], 0.07, 0.07, { radial: 8 });
        w.limb('wood', [V3(x - 1.4, 1.62, z), V3(x, 1.62, z), V3(x + 1.5, 1.62, z)], 0.075, 0.075, { radial: 10 });
        // The crank at the end of the windlass goes round as the rope is wound (see drawWater).
        this.crank = new THREE.Group();
        this.crank.position.set(x + 1.47, 1.62, z);
        const crankWood = w.pbr('weathered_planks', { color: this.burnt ? [0.5, 0.42, 0.36] : [1.9, 1.5, 1.15], vertexColors: false });
        for (const geo of [
            new THREE.CylinderGeometry(0.034, 0.04, 0.42, 8).translate(0, -0.15, 0),
            new THREE.CylinderGeometry(0.026, 0.03, 0.38, 8).rotateZ(PI / 2).translate(0.17, -0.33, 0),
        ]) {
            const part = new THREE.Mesh(geo, crankWood);
            part.castShadow = true;
            this.crank.add(part);
            w.disposables.push(geo);
        }
        this.crankGrip = new THREE.Object3D();
        this.crankGrip.position.set(0.2, -0.33, 0);
        this.crank.add(this.crankGrip);
        w.group.add(this.crank);
        for (let i = -5; i <= 5; i++) w.addStatic('canvas', prep(new THREE.TorusGeometry(0.093, 0.019, 6, 16).rotateY(PI / 2), trs(x + i * 0.037, 1.62, z), 0, () => [0.4 * tone, 0.29 * tone, 0.16 * tone]), x);
        this.bucket = new THREE.Group();
        const own = (geo, color) => {
            const m = new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0, side: THREE.DoubleSide });
            const mesh = new THREE.Mesh(geo, m);
            mesh.castShadow = true;
            this.bucket.add(mesh);
            w.disposables.push(geo, m);
            return mesh;
        };
        this.rope = own(new THREE.CylinderGeometry(0.017, 0.017, 1, 6).translate(0, 0.5, 0), this.burnt ? 0x4a3c2e : 0xb39a6c);
        own(new THREE.LatheGeometry([[0, 0], [0.12, 0], [0.165, 0.27], [0.15, 0.27], [0.11, 0.03]].map(([r, h]) => new THREE.Vector2(r, h)), 16), this.burnt ? 0x3a2c22 : 0x7a5434);
        own(new THREE.TorusGeometry(0.155, 0.011, 5, 16, PI).translate(0, 0.26, 0), 0x3c3634);
        this.bucket.position.set(x, 0.95, z + 0.093);
        w.group.add(this.bucket);
        this.drawWater(this.burnt ? 0.95 : 0.6);
    }

    /** Hang the bucket `y` metres above the ground on its rope, the windlass turned as far as that takes. */
    drawWater(y) {
        this.bucket.position.y = y;
        this.crank.rotation.x = -y / 0.093;
        this.rope.position.y = 0.41;
        this.rope.scale.y = max(0.05, 1.6 - y - 0.41);
    }

    /** A worked rug on the ground. */
    rug(x, z, wide, deep, yaw, field, light, dark) {
        const { world: w } = this;
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 144;
        const ctx = c.getContext('2d');
        ctx.fillStyle = dark;
        ctx.fillRect(0, 0, 256, 144);
        ctx.fillStyle = field;
        ctx.fillRect(10, 10, 236, 124);
        ctx.strokeStyle = light;
        ctx.lineWidth = 3;
        ctx.strokeRect(17, 17, 222, 110);
        ctx.fillStyle = light;
        for (let i = 0; i < 5; i++) {
            const cx = 48 + i * 40;
            for (const [s, col] of [[20, light], [14, dark], [7, light]]) {
                ctx.fillStyle = col;
                ctx.beginPath();
                ctx.moveTo(cx, 72 - s * 1.7); ctx.lineTo(cx + s * 0.9, 72); ctx.lineTo(cx, 72 + s * 1.7); ctx.lineTo(cx - s * 0.9, 72);
                ctx.fill();
            }
        }
        for (let i = 0; i < 1500; i++) {
            ctx.fillStyle = i % 2 ? 'rgba(255,240,210,0.06)' : 'rgba(0,0,0,0.10)';
            ctx.fillRect((i * 73.7) % 256, (i * 41.3) % 144, 5, 1);
        }
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        const geo = new THREE.PlaneGeometry(wide, deep, 14, 8).rotateX(-PI / 2);
        const p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) p.setY(i, 0.022 + 0.014 * sin(p.getX(i) * 4.1) * cos(p.getZ(i) * 5.3));
        geo.computeVertexNormals();
        const material = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const mesh = new THREE.Mesh(geo, material);
        mesh.position.set(x, 0, z);
        mesh.rotation.y = yaw;
        mesh.receiveShadow = true;
        w.group.add(mesh);
        w.disposables.push(tex, geo, material);
    }

    /** Cloth drying on a rope between two poles. */
    washing() {
        const { world: w } = this;
        const { V3 } = this.kit;
        const { x0, x1, z } = LINE;
        for (const x of [x0, x1]) w.limb('wood', [V3(x, -0.2, z), V3(x, 1.1, z), V3(x + (x === x0 ? -0.06 : 0.06), 2.25, z)], 0.05, 0.035);
        const mid = (x0 + x1) / 2;
        w.limb('wood', [V3(x0, 2.16, z), V3(mid, 1.98, z), V3(x1, 2.16, z)], 0.012, 0.012, { radial: 4 });
        this.washingCloths = [];
        for (const [x, wide, drop, dye] of [[9.5, 0.86, 1.15, 'linen'], [10.45, 0.74, 1.35, 'madder'], [11.3, 0.8, 0.95, 'linen'], [12.05, 0.5, 1.2, 'ochre']]) {
            const geo = new THREE.PlaneGeometry(wide, drop, 10, 10);
            geo.translate(0, -drop / 2, 0);
            const m = w.makeBannerMaterial('#fff', '#fff');
            m.map = this.cloths[dye];
            m.alphaTest = 0;
            const uv = geo.attributes.uv;
            for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.5 + 0.18, uv.getY(i) * 0.6);
            const mesh = new THREE.Mesh(geo, m);
            mesh.position.set(x, 2.0 + 0.16 * ((x - mid) / ((x1 - x0) / 2)) ** 2, z);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            w.group.add(mesh);
            w.disposables.push(geo);
            this.washingCloths.push(mesh);
        }
    }

    /** Firewood, grain sacks and the cart that brought them. */
    stores() {
        const { world: w } = this;
        const { prep, trs } = this.kit;
        const rng = w.rng;
        for (let row = 0; row < 4; row++) {
            for (let i = 0; i < 9 - row; i++) {
                const r = 0.075 + rng() * 0.03;
                this.log(-7.6 + i * 0.185 + row * 0.09, 0.1 + row * 0.16, -7.75, PI / 2 + 0.1, 0.95 + rng() * 0.16, r);
            }
        }
        for (const [x, z, lean, k] of [[7.75, -5.1, 0.12, 1], [8.25, -4.8, -0.22, 0.85], [-6.7, -8.3, 0.15, 1], [15.9, -5.3, 0.12, 1], [16.4, -5.0, -0.2, 0.9]]) {
            // A sack of grain: it has slumped, and its neck is tied with cord.
            const sack = new THREE.LatheGeometry([[0, 0], [0.24, 0.0], [0.33, 0.08], [0.35, 0.22], [0.3, 0.4], [0.2, 0.52], [0.09, 0.58], [0.055, 0.61], [0.12, 0.68], [0.1, 0.71], [0, 0.69]].map(([r, h]) => new THREE.Vector2(r, h)), 20);
            const p = sack.attributes.position;
            for (let i = 0; i < p.count; i++) {
                const a = Math.atan2(p.getZ(i), p.getX(i));
                const bulge = 1 + 0.07 * sin(a * 3 + x) + 0.04 * sin(a * 7) * (p.getY(i) > 0.4 ? 2.2 : 1);
                p.setXYZ(i, p.getX(i) * bulge, p.getY(i), p.getZ(i) * bulge);
            }
            sack.computeVertexNormals();
            w.addStatic('canvas', prep(sack, trs(x, 0.0, z, rng() * 6, k, k, k, lean * 0.6, lean), 0, (px, py) => {
                const t = py / k > 0.57 && py / k < 0.64 ? 0.35 : 0.5 + 0.5 * min(1, py / 0.5);
                return [0.34 * t, 0.235 * t, 0.125 * t];
            }), x);
        }
    }

    /** A cut log lying along `yaw`, with pale sawn ends. */
    log(x, y, z, yaw, len, r) {
        const { prep, trs } = this.kit;
        const w = this.world;
        const at = trs(x, y, z, yaw);
        const side = new THREE.CylinderGeometry(r * 0.96, r, len, 14, 1, true).rotateZ(PI / 2);
        const uv = side.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * r * 7, uv.getY(i) * len);
        w.addStatic('bark', prep(side, at), x);
        for (const s of [-1, 1]) {
            const end = new THREE.CircleGeometry(r * 0.97, 14).rotateY(s * PI / 2).translate(s * len / 2, 0, 0);
            w.addStatic('clay', prep(end, at, 0, () => (this.burnt ? [0.03, 0.025, 0.02] : [0.42, 0.27, 0.14])), x);
        }
    }

    /** A water jar of the country's red clay, `k` times 62 cm tall. Some lie broken open after the raid. */
    jar(x, z, k = 1, down = false, lift = 0) {
        const { prep, trs, fbm } = this.kit;
        const w = this.world;
        const y = w.heightFn(x, z) + lift;
        const turn = w.rng() * TAU;
        const at = down ? trs(x, y + 0.19 * k, z, turn, k, k, k, 0, 1.5) : trs(x, y, z, turn, k);
        const soot = this.burnt ? 0.42 : 1;
        const shape = new THREE.LatheGeometry(JAR.map(([r, h]) => new THREE.Vector2(r, h)), 22);
        const own = shape.attributes.position.clone(); // heights before it is laid down, for the painted bands
        let i = 0;
        const idx = shape.index;
        w.addStatic('clay', prep(shape, at, 0, (px, py, pz) => {
            const h = own.getY(idx.getX(i++));
            const band = (h > 0.35 && h < 0.4) || (h > 0.44 && h < 0.46) ? 0.45 : 1;
            const t = soot * band * (0.72 + 0.4 * fbm(px * 5, py * 5 + pz * 3, 9, 2)) * (0.62 + 0.38 * min(1, h / 0.22));
            return [0.5 * t, 0.205 * t, 0.095 * t];
        }), x);
        for (const s of [-1, 1]) {
            const ear = new THREE.TorusGeometry(0.075, 0.016, 6, 12, PI).rotateZ(-s * PI / 2).translate(s * 0.1, 0.475, 0);
            w.addStatic('clay', prep(ear, at, 0, () => [0.4 * soot, 0.16 * soot, 0.08 * soot]), x);
        }
    }

    /** A woven basket, with something in it. */
    basket(x, z, k = 1, burnt = false) {
        const { prep, trs } = this.kit;
        const w = this.world;
        const y = w.heightFn(x, z);
        const turn = w.rng() * TAU;
        const at = trs(x, y, z, turn, k);
        const weave = (px, py, pz) => {
            const a = Math.atan2(pz - z, px - x) + PI;
            const over = (Math.floor(a / TAU * 26) + Math.floor((py - y) / (0.045 * k))) % 2;
            const t = (over ? 1 : 0.55) * (burnt ? 0.2 : 1);
            return [0.46 * t, 0.29 * t, 0.12 * t];
        };
        const shape = new THREE.LatheGeometry([[0.02, 0.01], [0.21, 0.01], [0.25, 0.1], [0.275, 0.2], [0.29, 0.3], [0.31, 0.31], [0.27, 0.29], [0.24, 0.12]].map(([r, h]) => new THREE.Vector2(r, h)), 52);
        w.addStatic('canvas', prep(shape, at, 0, weave), x);
        if (burnt) return;
        const full = [[0.5, 0.3, 0.1], [0.55, 0.42, 0.2], [0.32, 0.36, 0.1], [0.4, 0.09, 0.05]][Math.floor(w.rng() * 4)];
        for (let i = 0; i < 16; i++) {
            const a = i * 2.4;
            const r = 0.2 * Math.sqrt(i / 16);
            w.addStatic('clay', prep(new THREE.IcosahedronGeometry(0.062, 1), trs(x + cos(a) * r * k, y + (0.25 + 0.05 * (1 - i / 16)) * k, z + sin(a) * r * k, 0, k), 0, () => full.map((c) => c * (0.75 + 0.4 * w.rng()))), x);
        }
    }

    bannersOfDavid() {
        const { world: w } = this;
        const tex = lyreBanner();
        const m = w.makeBannerMaterial('#fff', '#fff');
        m.map = tex;
        m.alphaTest = 0;
        w.disposables.push(tex);
        this.banners = [w.banner(1.25, -5.15, 3.5, m, 0.12), w.banner(9.35, -6.2, 3.5, m, -0.2)];
    }

    // ---- Tents -----------------------------------------------------------
    raise(def, i) {
        const { world: w, kit, burnt } = this;
        const seed = w.seed + i * 31;
        const shape = def.kind === 'long' ? longTent(kit, def, seed % 97) : bellTent(kit, def, seed % 97);
        const rnd = kit.mulberry32(9000 + i * 77);
        const uniforms = {
            uBurn: { value: 0 }, uFall: { value: 0 }, uLean: { value: new THREE.Vector2(0.86, 0.3) },
            uFrom: { value: new THREE.Vector4(shape.from.x, shape.from.y, shape.from.z, shape.reach) },
            uWindTime: w.windUniforms.uWindTime,
            uRagged: { value: 1.8 }, uGlow: { value: 7 }, uThrough: { value: CLOTHS[def.cloth].through },
        };
        const root = new THREE.Group();
        root.position.set(def.x, w.heightFn(def.x, def.z), def.z);
        root.rotation.y = def.yaw;
        const clothMat = burnable(new THREE.MeshStandardMaterial({
            map: this.cloths[def.cloth], vertexColors: true, side: THREE.DoubleSide, roughness: 0.97, metalness: 0, envMapIntensity: 0.6,
        }), uniforms, true);
        const cloth = new THREE.Mesh(shape.cloth, clothMat);
        cloth.customDepthMaterial = burnable(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }), uniforms, true);
        const wood = w.pbr('weathered_planks', { color: [1.9, 1.5, 1.15] });
        burnable(wood, uniforms, false);
        const poleGeo = kit.mergeGeometries(shape.poles, false);
        for (const g of shape.poles) g.dispose();
        const poles = new THREE.Mesh(poleGeo, wood);
        poles.customDepthMaterial = burnable(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), uniforms, false);
        for (const m of [cloth, poles]) {
            m.castShadow = m.receiveShadow = true;
            root.add(m);
        }
        w.disposables.push(shape.cloth, clothMat, cloth.customDepthMaterial, poleGeo, poles.customDepthMaterial);
        const ropeGeo = kit.mergeGeometries(shape.ropes, false);
        for (const g of shape.ropes) g.dispose();
        const ropeMat = new THREE.MeshStandardMaterial({ color: 0xa08a64, roughness: 1, metalness: 0, vertexColors: true });
        const ropes = new THREE.Mesh(ropeGeo, ropeMat);
        root.add(ropes);
        w.disposables.push(ropeGeo, ropeMat);
        w.group.add(root);
        root.updateMatrixWorld(true);
        const tent = {
            def, i, root, cloth, poles, ropes, uniforms, wood, raw: wood.color.clone(), black: new THREE.Color(0.16, 0.125, 0.11),
            spots: shape.spots, from: shape.from, reach: shape.reach, lit: -1, burn: 0, fall: 0, falling: -1, flames: null, source: null,
            time: def.kind === 'long' ? 9.5 : 7.5,
        };
        this.tents.push(tent);
        if (def.name) this[def.name] = tent;
        if (def.kind === 'long' && !burnt) this.furnish(tent, rnd);
        if (burnt) {
            // What three days leave: black poles, some of them down, with rags still on them.
            uniforms.uGlow.value = 0;
            uniforms.uRagged.value = 0.8;
            uniforms.uThrough.value *= 0.3;
            tent.burn = uniforms.uBurn.value = def.name === 'david' ? 0.8 : 0.66 + rnd() * 0.3;
            tent.fall = uniforms.uFall.value = def.name === 'david' ? 0.12 : rnd() < 0.3 ? 0.55 + rnd() * 0.35 : rnd() * 0.22;
            uniforms.uLean.value.set(rnd() < 0.5 ? -0.9 : 0.9, rnd() * 0.6 - 0.2);
            wood.color.copy(tent.black);
            ropes.visible = false;
            const { x, z } = def;
            for (let k = 0; k < 9; k++) {
                const a = rnd() * TAU;
                const r = (def.r ?? def.w * 0.42) * rnd();
                const px = x + cos(a) * r;
                const pz = z + sin(a) * r * (def.r ? 1 : 0.6);
                if (pz > -4) continue;
                w.block('char', px, pz, 0.6 + rnd() * 1.5, 0.1, 0.12, rnd() * PI, { tile: 1.4, roll: (rnd() - 0.5) * 0.35, lift: 0.04 });
            }
            w.addSmokeColumn(x, 0.1, z + 0.4, 1.5 + rnd() * 0.8, 6, 1.5);
        }
    }

    /** What a family keeps in an open tent: a worked cloth on the floor, cushions, bedding and jars. */
    furnish(tent, rnd) {
        const { world: w } = this;
        const { prep, trs } = this.kit;
        const { x, z, w: wide, d, yaw } = tent.def;
        const at = (lx, lz) => [x + lx * cos(yaw) + lz * sin(yaw), z - lx * sin(yaw) + lz * cos(yaw)];
        const dyes = [[0.3, 0.045, 0.03], [0.05, 0.085, 0.16], [0.36, 0.2, 0.07], [0.33, 0.25, 0.16]];
        const side = -(tent.def.curtain || 1);
        // The floor cloth runs back into the shade, so it is painted darker there.
        const [fx, fz] = at(side * wide * 0.1, 0.05);
        const floor = new THREE.BoxGeometry(wide * 0.68, 0.03, d * 0.8, 24, 1, 10);
        w.addStatic('canvas', prep(floor, trs(fx, 0.025, fz, yaw), 0, (px, py, pz) => {
            const lx = (px - x) * cos(yaw) - (pz - z) * sin(yaw);
            const lz = (px - x) * sin(yaw) + (pz - z) * cos(yaw);
            const k = 0.35 + 0.65 * this.kit.smooth(-d * 0.4, d * 0.35, lz);
            return (sin(lx * 4.3) > 0.1 ? [0.2, 0.045, 0.03] : [0.26, 0.17, 0.085]).map((c) => c * k);
        }), x);
        for (let i = 0; i < 6; i++) {
            const [px, pz] = at(side * wide * (0.36 - i * 0.115), -d * 0.36 + rnd() * 0.22);
            const c = dyes[Math.floor(rnd() * dyes.length)];
            // Stuffed cushions: square, pinched at the corners, propped against the back.
            const cushion = new THREE.SphereGeometry(1, 18, 12);
            const p = cushion.attributes.position;
            for (let k = 0; k < p.count; k++) {
                const q = (v) => Math.sign(v) * Math.pow(abs(v), 0.55);
                p.setXYZ(k, q(p.getX(k)) * 0.34, p.getY(k) * 0.13, q(p.getZ(k)) * 0.24);
            }
            cushion.computeVertexNormals();
            w.addStatic('canvas', prep(cushion, trs(px, 0.2, pz, yaw + (rnd() - 0.5) * 0.4, 1, 1, 1, 0.75), 0, (a, b) => { const k = 0.25 + 1.5 * min(0.5, b); return [c[0] * k, c[1] * k, c[2] * k]; }), x);
        }
        const [jx, jz] = at(side * wide * 0.42, -d * 0.12);
        this.jar(jx, jz, 1.1);
        const [bx, bz] = at(side * wide * 0.43, d * 0.12);
        this.basket(bx, bz, 0.95);
    }

    // ---- Fire ------------------------------------------------------------
    /** The smoke and the sparks of the raid, waiting for their tents to be lit. */
    fires() {
        const { world: w } = this;
        const smoke = [];
        const sparks = [];
        const tongues = [];
        const gates = { smoke: [], sparks: [], tongues: [] };
        const rnd = this.kit.mulberry32(5151);
        for (const t of this.tents) {
            const { x, z, w: wide, r } = t.def;
            const half = (wide ?? r * 2) * 0.42;
            const h = t.def.h;
            for (let i = 0; i < SMOKES; i++) {
                smoke.push(x + (rnd() - 0.5) * half * 2, h * 0.4, z - 0.3 - rnd() * 0.8, rnd(), 1.9 + rnd() * 1.3, 0.14 + rnd() * 0.07, 1.3);
                gates.smoke.push(1e9, 2e9);
            }
            for (let i = 0; i < SPARKS; i++) {
                sparks.push(x + (rnd() - 0.5) * half * 2, h * (0.3 + rnd() * 0.5), z + (rnd() - 0.3) * 1.2, rnd(), 1.5 + rnd(), 0.2 + rnd() * 0.25, 0.9);
                gates.sparks.push(1e9, 2e9);
            }
            for (let i = 0; i < TONGUES; i++) {
                const a = rnd() * TAU;
                tongues.push(x + cos(a) * half * rnd(), h * (0.12 + rnd() * 0.55), z + 0.5 + sin(a) * 0.6, rnd(), 1.1 + rnd() * 0.9, 0.9 + rnd() * 0.7, 0.3);
                gates.tongues.push(1e9, 2e9);
            }
        }
        this.tongues = new GatedParticles(this, 'FLAME', THREE.AdditiveBlending, tongues, gates.tongues, {
            uColor: { value: new THREE.Color(0xff6a18) },
            uColor2: { value: new THREE.Color(0xffb04a) },
            uGain: { value: 1.25 },
        });
        this.smoke = new GatedParticles(this, 'SMOKE', THREE.NormalBlending, smoke, gates.smoke, {
            uColor: { value: new THREE.Color(0x2a2422) },
            uColor2: { value: new THREE.Color(w.env.fire.color).multiplyScalar(0.4) },
            uGain: { value: 0.72 },
        });
        this.sparks = new GatedParticles(this, 'EMBER', THREE.AdditiveBlending, sparks, gates.sparks, {
            uColor: { value: new THREE.Color(0xff7a20) },
            uColor2: { value: new THREE.Color(0xff7a20) },
            uGain: { value: 6 },
        });
        // Torn, heavy smoke rather than the soft puffs of a cooking fire.
        this.smoke.material.defines.ASH_PLUME = 1;
    }

    /**
     * Set a tent alight. `from` is the spot the torch touched, in world space (the tent's own corner
     * when left out).
     */
    ignite(tent, from = null) {
        if (tent.lit >= 0) return;
        const w = this.world;
        tent.lit = 0;
        if (from) {
            const p = tent.root.worldToLocal(from.clone());
            tent.uniforms.uFrom.value.set(p.x, p.y, p.z, tent.reach);
            tent.from.copy(p);
        }
        const now = w.time;
        this.smoke?.open(tent.i * SMOKES, SMOKES, now + 0.5, now + 40);
        this.sparks?.open(tent.i * SPARKS, SPARKS, now + 0.6, now + tent.time + 6);
        this.tongues?.open(tent.i * TONGUES, TONGUES, now + tent.time * 0.22, now + tent.time * 1.3);
        const big = tent.def.kind === 'long' ? 1.25 : 1;
        tent.flames = tent.spots.map((p, k) => {
            const flame = makeFlame({ width: 1, height: 1, intensity: 2.0, speed: 0.75 + (k % 3) * 0.2, axis: new THREE.Vector3(0.12 + 0.1 * (k % 2), 1, 0) });
            flame.visible = false;
            flame.renderOrder = 6;
            w.group.add(flame);
            w.disposables.push(flame.material);
            return { mesh: flame, p, d: p.distanceTo(tent.from), w: (1.5 + (k * 0.37) % 0.7) * big, h: (2.2 + (k * 0.53) % 1.2) * big };
        });
        const { x, z, d, r } = tent.def;
        tent.source = { x, y: 1.9, z: z + (d ?? r * 2) * 0.5 + 0.5, intensity: 0, phase: x * 1.7 + z, w: 0 };
        w.fireSources.push(tent.source);
    }

    /** Bring a burning tent down, over `seconds`. `lean` is the way it falls in its own x and z. */
    collapse(tent, seconds = 1.5, lean = null) {
        if (tent.falling >= 0) return;
        tent.falling = 0;
        tent.fallTime = seconds;
        if (lean) tent.uniforms.uLean.value.set(...lean);
    }

    update(dt) {
        const { smooth } = this.kit;
        const p = this._p || (this._p = new THREE.Vector3());
        for (const t of this.tents) {
            if (t.lit < 0) continue;
            t.lit += dt;
            const k = t.lit / t.time;
            // A torch takes a moment to catch; then the fire feeds itself.
            t.burn = min(0.97, Math.pow(k, 1.25));
            t.uniforms.uBurn.value = t.burn;
            t.wood.color.lerpColors(t.raw, t.black, smooth(0.15, 0.8, k));
            t.ropes.visible = k < 0.42;
            if (t.falling >= 0 && t.fall < 1) {
                t.falling += dt;
                const f = min(1, t.falling / t.fallTime);
                t.fall = f * f * (1.6 - 0.6 * f);
                t.uniforms.uFall.value = min(1, t.fall);
            }
            const front = t.burn * (t.reach + 1.9);
            const angle = min(1, t.fall) * 1.46;
            const lean = t.uniforms.uLean.value;
            for (const f of t.flames) {
                const past = front - f.d;
                const on = smooth(-0.5, 1.0, past) * (1 - 0.72 * smooth(5, 9, past)) * (1 - 0.5 * smooth(1.1, 2.6, k));
                f.mesh.visible = on > 0.02;
                if (!f.mesh.visible) continue;
                const up = f.p.y * cos(angle) * (1 - 0.35 * smooth(1, 4, past));
                p.set(f.p.x + lean.x * f.p.y * sin(angle), max(0.05, up - 0.35), f.p.z + lean.y * f.p.y * sin(angle));
                t.root.localToWorld(p);
                f.mesh.position.copy(p);
                f.mesh.scale.set(f.w * (0.4 + 0.6 * on), f.h * on * (0.9 + 0.1 * sin(this.world.time * 7 + f.d * 5)), 1);
                f.mesh.material.uniforms.uAlpha.value = min(1, on * 1.3);
            }
            t.source.intensity = 70 * smooth(0.05, 0.5, k) * (1 - 0.45 * smooth(1.2, 2.4, k));
        }
    }
}

const lerpN = (a, b, t) => a + (b - a) * t;
const kitClamp = (v) => max(0, min(1, v));

// The night camp between chapters is pitched with the same tents (see vigilCamp.js).
export { CLOTHS, weave, longTent, bellTent };
