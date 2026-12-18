import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadSurface } from './surfaceLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ATMOSPHERE, applyAtmosphereUniforms } from './render/pipeline.js';
import { FIGHTER_LIGHT } from './render/lights.js';
import { SkyDome } from './render/sky.js';
import { makeFlame } from './fireFx.js';
import { withRetry } from './loadRetry.js';
import { Village } from './village.js';
import { VigilCamp } from './vigilCamp.js';

/**
 * Stage environments: real 3D terrain, photoscanned rocks and plants, masonry,
 * fire, water and weather, lit by one sun, the baked sky and a small pool of
 * fire lights. Everything is placed from a seeded generator, so a stage looks
 * the same on every load.
 */

export const ROAD_MIN_X = -8;
export const ROAD_MAX_X = 96;
export const ROAD_MIN_Z = -3.3;
export const ROAD_MAX_Z = 3.3;

const TEX_IDS = [
    'burned_ground_01', 'dry_ground_rocks', 'rocky_trail_02', 'gravelly_sand', 'forrest_ground_01',
    'rock_boulder_dry', 'large_sandstone_blocks', 'weathered_planks', 'sandy_gravel_02',
    'brown_mud_leaves_01', 'coast_sand_rocks_02', 'medieval_blocks_02', 'bark_brown_02',
];
const MODEL_IDS = [
    'namaqualand_boulder_02', 'namaqualand_boulder_03', 'namaqualand_boulder_05', 'namaqualand_rocks_01',
    'namaqualand_boulders_01', 'quiver_tree_01', 'quiver_tree_02', 'dead_tree_trunk', 'dead_tree_trunk_02',
    'wild_rooibos_bush', 'shrub_02', 'shrub_04', 'grass_medium_01', 'stone_fire_pit', 'wooden_crate_02',
    'wine_barrel_01', 'wicker_basket_01', 'ceramic_vase_03', 'rock_face_01', 'rock_moss_set_01', 'tree_stump_01',
];
const FOLIAGE_MODELS = new Set(['wild_rooibos_bush', 'shrub_02', 'shrub_04', 'grass_medium_01', 'quiver_tree_01', 'quiver_tree_02']);
const ASSET_BASE = new URL('../assets/env/', import.meta.url).href;
const CHUNK = 32;
const POOL_LIGHTS = 3;
// The great gate of the last chapter (see StageWorld3D.greatGate): metres.
const GATE = {
    half: 3.6,        // half the width of the opening; each door leaf is this wide
    height: 7.6,      // the doors
    towerW: 5.4,
    towerH: 12.6,
    reach: 9.4,       // how far the gatehouse runs along the wall to either side of the middle
    barY: 1.55,       // the bar that holds the doors shut, at the height a blade comes down
    yardDepth: 23,    // the prison yard behind, from the wall to its back wall
    penDepth: 15,     // how far behind the wall the stockade of the pens stands
};

// ---------------------------------------------------------------------------
// Deterministic random + noise
// ---------------------------------------------------------------------------
function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
}
function hash2(ix, iz, seed) {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, z, seed = 0) {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx);
    const uz = fz * fz * (3 - 2 * fz);
    const a = hash2(ix, iz, seed);
    const b = hash2(ix + 1, iz, seed);
    const c = hash2(ix, iz + 1, seed);
    const d = hash2(ix + 1, iz + 1, seed);
    return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
function fbm(x, z, seed = 0, oct = 4) {
    let v = 0;
    let amp = 0.5;
    let f = 1;
    for (let i = 0; i < oct; i++) {
        v += amp * vnoise(x * f, z * f, seed + i * 101);
        f *= 2.03;
        amp *= 0.5;
    }
    return v;
}
function ridged(x, z, seed = 0, oct = 4) {
    let v = 0;
    let amp = 0.5;
    let f = 1;
    for (let i = 0; i < oct; i++) {
        v += amp * (1 - Math.abs(vnoise(x * f, z * f, seed + i * 57) * 2 - 1));
        f *= 2.1;
        amp *= 0.5;
    }
    return v;
}
/** smoothstep that also works with a > b */
function smooth(a, b, v) {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
}
const lerp = (a, b, t) => a + (b - a) * t;
const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
/** Hex colours are sRGB; [r, g, b] arrays are linear multipliers and may exceed 1 to lift a dark texture. */
const toColor = (c) => (Array.isArray(c) ? new THREE.Color(c[0], c[1], c[2]) : new THREE.Color(c));

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
/** Planar UVs in world metres chosen by the dominant normal axis, so masonry keeps one texel density. */
function projectUV(geo, metres) {
    const p = geo.attributes.position;
    const n = geo.attributes.normal;
    const uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
        const ax = Math.abs(n.getX(i));
        const ay = Math.abs(n.getY(i));
        const az = Math.abs(n.getZ(i));
        let u;
        let v;
        if (ay >= ax && ay >= az) {
            u = p.getX(i);
            v = p.getZ(i);
        } else if (ax >= az) {
            u = p.getZ(i);
            v = p.getY(i);
        } else {
            u = p.getX(i);
            v = p.getY(i);
        }
        uv[i * 2] = u / metres;
        uv[i * 2 + 1] = v / metres;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/**
 * Normalise a piece of static scenery: world transform baked in, non-indexed,
 * only position/normal/uv/color so pieces merge into one draw call per material.
 */
function prep(geo, matrix = null, uvMetres = 0, tint = null) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (matrix) g.applyMatrix4(matrix);
    for (const k of Object.keys(g.attributes)) {
        if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    }
    if (uvMetres > 0) projectUV(g, uvMetres);
    const p = g.attributes.position;
    const col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
        const t = tint ? tint(p.getX(i), p.getY(i), p.getZ(i)) : 1;
        if (typeof t === 'number') {
            col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = t;
        } else {
            col[i * 3] = t[0];
            col[i * 3 + 1] = t[1];
            col[i * 3 + 2] = t[2];
        }
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
}

const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
function trs(x, y, z, yaw = 0, sx = 1, sy = sx, sz = sx, pitch = 0, roll = 0) {
    _e.set(pitch, yaw, roll, 'YXZ');
    _q.setFromEuler(_e);
    return new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
}

// ---------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------
function makeFireTexture() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 192;
    const ctx = c.getContext('2d');
    const gOuter = ctx.createRadialGradient(64, 128, 6, 64, 114, 62);
    gOuter.addColorStop(0.0, 'rgba(255, 250, 210, 1.0)');
    gOuter.addColorStop(0.28, 'rgba(255, 180, 48, 0.94)');
    gOuter.addColorStop(0.62, 'rgba(235, 68, 12, 0.58)');
    gOuter.addColorStop(1.0, 'rgba(120, 12, 0, 0.0)');
    ctx.fillStyle = gOuter;
    ctx.beginPath();
    ctx.moveTo(64, 8);
    ctx.bezierCurveTo(106, 58, 118, 124, 96, 166);
    ctx.bezierCurveTo(80, 188, 48, 188, 32, 166);
    ctx.bezierCurveTo(10, 124, 22, 58, 64, 8);
    ctx.closePath();
    ctx.fill();
    const gTip = ctx.createRadialGradient(58, 74, 4, 64, 72, 46);
    gTip.addColorStop(0.0, 'rgba(255, 225, 110, 0.85)');
    gTip.addColorStop(0.55, 'rgba(255, 96, 18, 0.45)');
    gTip.addColorStop(1.0, 'rgba(180, 20, 0, 0.0)');
    ctx.fillStyle = gTip;
    ctx.fillRect(0, 0, 128, 140);
    const gCore = ctx.createRadialGradient(64, 140, 2, 64, 134, 28);
    gCore.addColorStop(0.0, 'rgba(255, 255, 240, 1.0)');
    gCore.addColorStop(0.55, 'rgba(255, 210, 95, 0.72)');
    gCore.addColorStop(1.0, 'rgba(255, 120, 20, 0.0)');
    ctx.fillStyle = gCore;
    ctx.fillRect(28, 96, 72, 84);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

function makeSmokeTexture() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 58);
    g.addColorStop(0.0, 'rgba(38, 34, 42, 0.55)');
    g.addColorStop(0.55, 'rgba(28, 25, 32, 0.25)');
    g.addColorStop(1.0, 'rgba(18, 16, 22, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
}

function makeGodRayTexture() {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0.0, 'rgba(255,255,255,0.0)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.24)');
    g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 128);
    return new THREE.CanvasTexture(c);
}

/** A ragged clump of leaves on a transparent ground, for canopy cards: dense in the middle, single leaves at the rim. */
function makeLeafTexture() {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const rnd = mulberry32(9137);
    for (let i = 0; i < 230; i++) {
        const a = rnd() * 6.283;
        const r = Math.pow(rnd(), 0.6) * 118;
        const len = 7 + rnd() * 11;
        ctx.save();
        ctx.translate(128 + Math.cos(a) * r, 128 + Math.sin(a) * r * 0.86);
        ctx.rotate(rnd() * 6.283);
        ctx.fillStyle = `hsl(${88 + rnd() * 44}, ${28 + rnd() * 24}%, ${22 + rnd() * 34}%)`;
        ctx.beginPath();
        ctx.ellipse(0, 0, len, len * (0.32 + rnd() * 0.16), 0, 0, 6.283);
        ctx.fill();
        ctx.restore();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    // No mip chain: averaged alpha would turn a distant card into a solid square.
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    return tex;
}

/** A beam of light seen side-on: soft across its width, streaked, brightest high up and fading out at both ends. */
function makeShaftTexture() {
    const w = 64;
    const h = 256;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
        const v = y / (h - 1); // 0 at the top of the beam
        const along = smooth(0, 0.14, v) * (1 - 0.7 * smooth(0.2, 1, v)) * (1 - smooth(0.9, 1, v));
        for (let x = 0; x < w; x++) {
            const u = x / (w - 1);
            const across = Math.pow(Math.sin(Math.PI * u), 1.6);
            const streak = 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(x * 0.61 + 1.3)) * (0.5 + 0.5 * Math.sin(x * 0.23 + 4.0));
            const i = (y * w + x) * 4;
            img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
            img.data[i + 3] = Math.round(255 * along * across * streak);
        }
    }
    ctx.putImageData(img, 0, 0);
    return new THREE.CanvasTexture(c);
}

/** Tileable ripple normal map built from a handful of integer-frequency waves. */
function makeWaterNormalTexture() {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const rnd = mulberry32(991);
    const waves = [];
    for (let i = 0; i < 14; i++) {
        waves.push({
            fx: Math.round((rnd() - 0.5) * 16),
            fy: Math.round((rnd() - 0.5) * 16) || 1,
            ph: rnd() * 6.283,
            amp: 0.5 + rnd() * 0.6,
        });
    }
    const height = (x, y) => {
        let h = 0;
        for (const w of waves) {
            const f = Math.hypot(w.fx, w.fy) || 1;
            h += Math.sin((x * w.fx + y * w.fy) * 6.2831853 + w.ph) * w.amp / f;
        }
        return h;
    };
    const e = 1 / size;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const u = x / size;
            const v = y / size;
            const dx = (height(u + e, v) - height(u - e, v)) * 3.2;
            const dy = (height(u, v + e) - height(u, v - e)) * 3.2;
            const len = Math.hypot(dx, dy, 1);
            const i = (y * size + x) * 4;
            img.data[i] = (-dx / len * 0.5 + 0.5) * 255;
            img.data[i + 1] = (-dy / len * 0.5 + 0.5) * 255;
            img.data[i + 2] = (1 / len * 0.5 + 0.5) * 255;
            img.data[i + 3] = 255;
        }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
}

/** Woven cloth with stripes and grime, used for tents and awnings. */
function makeClothTexture(base, stripe, seed) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d');
    const rnd = mulberry32(seed);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 256, 256);
    if (stripe) {
        ctx.fillStyle = stripe;
        for (let x = 0; x < 256; x += 64) ctx.fillRect(x + 8, 0, 20, 256);
    }
    for (let i = 0; i < 2600; i++) {
        const v = rnd();
        ctx.fillStyle = v > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
        ctx.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 2, 6 + rnd() * 20);
    }
    for (let i = 0; i < 26; i++) {
        const x = rnd() * 256;
        const y = rnd() * 256;
        const r = 10 + rnd() * 46;
        const g = ctx.createRadialGradient(x, y, 2, x, y, r);
        g.addColorStop(0, 'rgba(20,14,10,0.30)');
        g.addColorStop(1, 'rgba(20,14,10,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
}

/** War banner: field colour, a plain device, and a torn lower edge in the alpha channel. */
function makeBannerTexture(field, device) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 320;
    const ctx = c.getContext('2d');
    ctx.fillStyle = field;
    ctx.fillRect(0, 0, 128, 320);
    ctx.strokeStyle = device;
    ctx.lineWidth = 7;
    ctx.strokeRect(10, 10, 108, 250);
    ctx.fillStyle = device;
    ctx.beginPath();
    ctx.arc(64, 120, 30, 0.25 * Math.PI, 1.75 * Math.PI);
    ctx.arc(76, 120, 23, 1.68 * Math.PI, 0.32 * Math.PI, true);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(60, 150, 8, 70);
    const rnd = mulberry32(77);
    for (let i = 0; i < 900; i++) {
        ctx.fillStyle = rnd() > 0.5 ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.04)';
        ctx.fillRect(rnd() * 128, rnd() * 320, 1 + rnd() * 2, 4 + rnd() * 16);
    }
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.moveTo(0, 320);
    let x = 0;
    while (x < 128) {
        const w = 10 + rnd() * 16;
        ctx.lineTo(x + w * 0.5, 262 + rnd() * 40);
        ctx.lineTo(x + w, 320);
        x += w;
    }
    ctx.closePath();
    ctx.fill();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

// ---------------------------------------------------------------------------
// Shader pieces
// ---------------------------------------------------------------------------
const TERRAIN_PARS = /* glsl */ `
uniform sampler2D uMapB;
uniform sampler2D uNormalB;
uniform sampler2D uArmB;
uniform vec4 uTile;   // x: surround tiles per metre, y: lane tiles per metre, z: macro tint amount
uniform vec4 uLane;   // x: inner half-width, y: outer half-width, z: edge wobble, w: centre z
uniform vec4 uWet;    // x: centre z, y: half-width, z: strength
uniform vec3 uMacroTint;
uniform vec3 uLaneTint;
uniform sampler2D uMapC;
uniform sampler2D uNormalC;
uniform sampler2D uArmC;
uniform vec4 uCliff;  // rgb: tint, w: tiles per metre
varying vec2 vTerrainX; // x: steepness, y: world height
vec3 terrainArm;
vec3 terrainNrm;
float thash( vec2 p ) {
    vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
    p3 += dot( p3, p3.yzx + 33.33 );
    return fract( ( p3.x + p3.y ) * p3.z );
}
float tnoise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    vec2 u = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( thash( i ), thash( i + vec2( 1.0, 0.0 ) ), u.x ),
                mix( thash( i + vec2( 0.0, 1.0 ) ), thash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}`;

const TERRAIN_MAP = /* glsl */ `
{
    vec2 tuv = vMapUv; // world metres (x, z)
    float macro = tnoise( tuv * 0.043 ) * 0.6 + tnoise( tuv * 0.19 + 7.3 ) * 0.4;
    float macro2 = tnoise( tuv * 0.11 + 31.7 );
    float wobble = ( tnoise( tuv * 0.42 ) - 0.5 ) * uLane.z + ( tnoise( tuv * 1.7 ) - 0.5 ) * uLane.z * 0.35;
    float lane = 1.0 - smoothstep( uLane.x, uLane.y, abs( tuv.y - uLane.w ) + wobble );
    vec2 uvA = tuv * uTile.x;
    vec2 uvB = tuv * uTile.y;
    // The ground fills half the screen and has twelve textures to read, so each is read only where it shows.
    // No colour in a picture is brighter than 1. Beyond these two bounds the blend below is therefore 0 or 1.
    bool useA = lane < 0.92;
    bool useB = ( lane - 0.5 ) * 2.4 + 0.5 + 0.5 * max( uLaneTint.r, max( uLaneTint.g, uLaneTint.b ) ) > 0.0;
    // Inside a branch the graphics card cannot work out how far apart neighbouring pixels are, so it is told.
    vec2 dxA = dFdx( uvA ), dyA = dFdy( uvA ), dxB = dFdx( uvB ), dyB = dFdy( uvB );
    vec4 cA = vec4( 0.0 );
    vec4 cB = vec4( 0.0 );
    if ( useA ) {
        cA = textureGrad( map, uvA, dxA, dyA );
        // A second, much larger copy of the same texture hides the repeat.
        float wide = smoothstep( 0.3, 0.7, macro2 ) * 0.55;
        if ( wide > 0.0 ) cA = mix( cA, textureGrad( map, uvA * 0.283 + vec2( 0.37, 0.11 ), dxA * 0.283, dyA * 0.283 ), wide );
    }
    if ( useB ) {
        cB = textureGrad( uMapB, uvB, dxB, dyB );
        float wide = smoothstep( 0.35, 0.75, macro ) * 0.4;
        if ( wide > 0.0 ) cB = mix( cB, textureGrad( uMapB, uvB * 0.31 + vec2( 0.13, 0.57 ), dxB * 0.31, dyB * 0.31 ), wide );
        cB.rgb *= uLaneTint;
    }
    float lumA = dot( cA.rgb, vec3( 0.333 ) );
    float lumB = dot( cB.rgb, vec3( 0.333 ) );
    float blend = clamp( ( lane - 0.5 ) * 2.4 + 0.5 + ( lumB - lumA ) * 0.5, 0.0, 1.0 );
    vec3 albedo = mix( cA.rgb, cB.rgb, blend );
    albedo *= mix( vec3( 1.0 ), uMacroTint, ( 1.0 - macro ) * uTile.z );
    albedo *= 0.84 + 0.32 * macro;
    vec3 armA = vec3( 0.0 ), nrmA = vec3( 0.0 ), armB = vec3( 0.0 ), nrmB = vec3( 0.0 );
    if ( blend < 1.0 ) {
        armA = textureGrad( roughnessMap, uvA, dxA, dyA ).rgb;
        nrmA = textureGrad( normalMap, uvA, dxA, dyA ).xyz;
    }
    if ( blend > 0.0 ) {
        armB = textureGrad( uArmB, uvB, dxB, dyB ).rgb;
        nrmB = textureGrad( uNormalB, uvB, dxB, dyB ).xyz;
    }
    terrainArm = mix( armA, armB, blend );
    terrainNrm = mix( nrmA, nrmB, blend );
    // Steep ground turns to bare rock, projected from the side so it does not stretch.
    float cw = smoothstep( 0.3, 0.62, vTerrainX.x + ( macro2 - 0.5 ) * 0.3 );
    vec2 uvC = vec2( tuv.x + tuv.y * 0.55, vTerrainX.y * 1.15 ) * uCliff.w;
    vec2 dxC = dFdx( uvC ), dyC = dFdy( uvC );
    if ( cw > 0.0 ) {
        vec3 cC = textureGrad( uMapC, uvC, dxC, dyC ).rgb;
        cC = mix( cC, textureGrad( uMapC, uvC * 0.37 + vec2( 0.21, 0.63 ), dxC * 0.37, dyC * 0.37 ).rgb, 0.4 );
        albedo = mix( albedo, cC * uCliff.rgb * ( 0.8 + 0.4 * macro ), cw );
        terrainArm = mix( terrainArm, textureGrad( uArmC, uvC, dxC, dyC ).rgb, cw );
        terrainNrm = mix( terrainNrm, textureGrad( uNormalC, uvC, dxC, dyC ).xyz, cw );
    }
    float wet = uWet.z * ( 1.0 - smoothstep( uWet.y * 0.55, uWet.y, abs( tuv.y - uWet.x ) + wobble * 0.5 ) );
    albedo *= mix( 1.0, 0.5, wet );
    terrainArm.g *= mix( 1.0, 0.32, wet );
    #ifdef WAGON_RUTS
        // The two iron rims compress the dirt. Fine gravel breaks up each lip.
        float grit = tnoise( tuv * vec2( 7.0, 18.0 ) );
        float centre = tuv.y + 2.3 + 0.24 * ( macro2 - 0.5 ) + ( grit - 0.5 ) * 0.045;
        float edge = abs( centre ) - 1.0;
        float wear = smoothstep( 0.12, 0.66, tnoise( tuv * vec2( 0.54, 1.7 ) ) + 0.18 * grit );
        float rut = ( 1.0 - smoothstep( 0.025, 0.135, abs( edge ) ) ) * wear;
        float shoulder = ( 1.0 - smoothstep( 0.06, 0.21, abs( edge ) ) ) * wear;
        albedo *= 1.0 + 0.17 * shoulder - 0.62 * rut;
        terrainNrm.y += sign( centre * edge ) * ( shoulder - rut ) * 0.14;
        terrainArm.g *= 1.0 - 0.32 * rut;
        // Small patches of damp ash catch the sunset across the street.
        float damp = smoothstep( 0.52, 0.81, macro2 * 0.65 + tnoise( tuv * 1.3 ) * 0.28 + grit * 0.16 );
        albedo *= 1.0 - 0.39 * damp;
        terrainArm.g = max( 0.64, terrainArm.g * ( 1.0 - 0.35 * damp ) );
    #endif
    diffuseColor.rgb *= albedo;
}`;

function patchTerrainShader(shader, uniforms) {
    applyAtmosphereUniforms(shader);
    Object.assign(shader.uniforms, uniforms);
    const C = THREE.ShaderChunk;
    shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aCliff;\nvarying vec2 vTerrainX;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTerrainX = vec2( aCliff, position.y );');
    shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_pars_fragment>', `#include <map_pars_fragment>\n${TERRAIN_PARS}`)
        .replace('#include <map_fragment>', TERRAIN_MAP)
        .replace('#include <roughnessmap_fragment>', C.roughnessmap_fragment.replace('texture2D( roughnessMap, vRoughnessMapUv )', 'vec4( terrainArm, 1.0 )'))
        .replace('#include <normal_fragment_maps>', C.normal_fragment_maps.replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;', 'vec3 mapN = terrainNrm * 2.0 - 1.0;'))
        .replace('#include <aomap_fragment>', C.aomap_fragment.replace('texture2D( aoMap, vAoMapUv ).r', 'terrainArm.r'));
}

const WIND_PARS = /* glsl */ `
uniform float uWindTime;
uniform vec3 uWind; // x: amplitude, y: height the sway is normalised to, z: gust frequency
`;
const WIND_VERTEX = /* glsl */ `
#include <begin_vertex>
{
    #ifdef USE_INSTANCING
        vec3 wOrigin = instanceMatrix[3].xyz;
    #else
        vec3 wOrigin = modelMatrix[3].xyz;
    #endif
    float wBend = clamp( position.y / uWind.y, 0.0, 1.0 );
    wBend *= wBend;
    float wPhase = wOrigin.x * 0.31 + wOrigin.z * 0.47;
    float wGust = sin( uWindTime * uWind.z + wPhase ) + 0.45 * sin( uWindTime * uWind.z * 2.7 + wPhase * 1.9 + position.x * 2.0 );
    transformed.x += wGust * uWind.x * wBend;
    transformed.z += cos( uWindTime * uWind.z * 0.8 + wPhase ) * uWind.x * 0.45 * wBend;
}`;

const PARTICLE_VERT = /* glsl */ `
attribute vec3 aOrigin;
attribute vec4 aData; // seed, scale, speed, drift
uniform float uTime;
varying vec2 vUv;
varying float vFade;
varying float vSeed;
varying float vAge;
varying float vDist;
void main() {
    vUv = uv;
    vSeed = aData.x;
    float s = aData.y;
    float age = fract( uTime * aData.z + aData.x * 7.31 );
    vAge = age;
    vec3 c = aOrigin;
    vec2 size;
    #if defined( FLAME )
        float curl = sin( uTime * 7.0 + aData.x * 40.0 + age * 5.0 );
        c.x += ( curl * 0.16 * age + ( fract( aData.x * 13.7 ) - 0.5 ) * 0.34 * age + aData.w * age * age ) * s;
        c.y += ( 0.26 + age * 1.3 ) * s;
        size = vec2( 0.72 + ( 1.0 - age ) * 0.42, 0.95 + sin( age * 3.14159 ) * 0.65 ) * s;
        vFade = sin( age * 3.14159 );
    #elif defined( SMOKE )
        c.x += ( sin( uTime * 0.7 + aData.x * 20.0 + age * 3.0 ) * 0.3 + age * age * aData.w ) * s;
        c.y += ( 0.9 + age * 4.4 ) * s;
        size = vec2( 0.9 + age * 2.6 ) * s;
        vFade = smoothstep( 0.0, 0.18, age ) * ( 1.0 - age );
    #elif defined( MIST )
        // Ground mist: wide flat sheets that drift sideways and never climb.
        c.x += ( sin( uTime * 0.23 + aData.x * 20.0 ) * 0.8 + ( age - 0.5 ) * aData.w ) * s;
        c.y += ( 0.3 + age * 0.45 ) * s;
        size = vec2( 2.6 + age * 1.8, 0.95 + age * 0.5 ) * s;
        vFade = sin( age * 3.14159 );
    #elif defined( MOTE )
        // Fireflies and lit dust: they wander around their origin and blink, never rising away.
        float ph = uTime * aData.z + aData.x * 40.0;
        c.x += ( sin( ph * 0.9 ) + 0.5 * sin( ph * 2.3 + aData.x * 9.0 ) ) * 0.7 * s;
        c.y += ( sin( ph * 1.3 + aData.x * 17.0 ) * 0.35 + 0.25 * sin( ph * 0.37 ) ) * s;
        c.z += cos( ph * 0.7 + aData.x * 5.0 ) * 0.6 * s;
        size = vec2( 0.05 + 0.05 * fract( aData.x * 91.0 ) ) * ( 0.6 + aData.w );
        vFade = smoothstep( 0.15, 0.6, sin( uTime * ( 0.9 + fract( aData.x * 7.7 ) * 1.4 ) + aData.x * 60.0 ) );
    #else
        c.x += ( sin( uTime * 3.3 + aData.x * 50.0 ) * 0.3 + age * aData.w ) * s;
        c.z += cos( uTime * 2.7 + aData.x * 31.0 ) * 0.25 * s;
        c.y += 0.3 + age * 3.4 * s;
        size = vec2( 0.045 + 0.04 * fract( aData.x * 91.0 ) );
        vFade = ( 1.0 - age ) * ( 0.55 + 0.45 * sin( uTime * 17.0 + aData.x * 100.0 ) );
    #endif
    vec4 mv = viewMatrix * vec4( c, 1.0 );
    mv.xy += position.xy * size;
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
}`;

const PARTICLE_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uColor;
uniform vec3 uColor2;
uniform float uGain;
uniform vec3 uHaze;
uniform float uHazeK;
varying vec2 vUv;
varying float vFade;
varying float vSeed;
varying float vAge;
varying float vDist;
float phash( vec2 p ) {
    vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
    p3 += dot( p3, p3.yzx + 33.33 );
    return fract( ( p3.x + p3.y ) * p3.z );
}
float pnoise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    vec2 u = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( phash( i ), phash( i + vec2( 1.0, 0.0 ) ), u.x ),
                mix( phash( i + vec2( 0.0, 1.0 ) ), phash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
void main() {
    float haze = 1.0 - exp( - vDist * uHazeK );
    #if defined( FLAME )
        vec4 t = texture2D( uMap, vUv );
        vec3 tint = mix( uColor, uColor2, step( 0.62, fract( vSeed * 3.17 ) ) );
        gl_FragColor = vec4( t.rgb * tint * ( uGain * vFade * t.a * ( 1.0 - haze * 0.7 ) ), 1.0 );
    #elif defined( SMOKE ) || defined( MIST )
        float d = length( vUv - 0.5 ) * 2.0;
        float billow = pnoise( vUv * 3.5 + vSeed * 17.0 + vAge * 1.5 );
        #ifdef ASH_PLUME
            float curl = pnoise( vUv * 8.0 + vec2( vSeed * 19.0, -vAge * 3.0 ) );
            d += ( billow - 0.5 ) * 0.47 + ( curl - 0.5 ) * 0.18;
        #endif
        float a = ( 1.0 - smoothstep( 0.15, 1.0, d ) ) * ( 0.45 + 0.55 * billow );
        vec3 col = mix( uColor2, uColor, smoothstep( 0.0, 0.3, vAge ) );
        col = mix( col, uHaze, haze );
        gl_FragColor = vec4( col, a * vFade * uGain );
    #else
        float d = length( vUv - 0.5 ) * 2.0;
        gl_FragColor = vec4( uColor * ( uGain * smoothstep( 1.0, 0.0, d ) * vFade ), 1.0 );
    #endif
}`;

const RAIN_VERT = /* glsl */ `
attribute vec4 aRnd;
uniform float uTime;
uniform float uCamX;
varying float vA;
varying vec2 vUv;
void main() {
    vUv = uv;
    float spd = 17.0 + aRnd.w * 8.0;
    float y = 15.0 - mod( aRnd.y * 15.0 + uTime * spd, 15.0 );
    float x = uCamX + ( fract( aRnd.x - uCamX / 56.0 ) - 0.5 ) * 56.0 + y * 0.2;
    float z = mix( -30.0, 10.0, aRnd.z );
    vec4 mv = viewMatrix * vec4( x, y, z, 1.0 );
    mv.x += position.x * 0.016 + position.y * 0.19;
    mv.y += position.y * 0.95;
    vA = 0.25 + 0.5 * aRnd.w;
    gl_Position = projectionMatrix * mv;
}`;
const RAIN_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vA;
varying vec2 vUv;
void main() {
    gl_FragColor = vec4( uColor * vA * sin( vUv.y * 3.14159 ), 1.0 );
}`;

// ---------------------------------------------------------------------------
// Environment definitions
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Lane terrain: the rocks and pits of the fighting lane
// ---------------------------------------------------------------------------
/** Height reported for the bottom of a pit: far enough down that nothing lands on it. */
export const PIT_FLOOR = -30;

/**
 * What the feet stand on along the lane. Stages without a `terrain` block have none of this
 * and every fighter keeps walking on y = 0. Features span the full depth of the lane, so the
 * height depends on x alone.
 *
 * - rocks: `{ x0, x1, h, rampL, rampR }`, a shelf of height `h`. A ramp length of 0 is a sheer
 *   face. Overlapping rocks stack as the highest of them, which is how stairs are made.
 * - pits: `[x0, x1]`, a drop with no floor.
 */
export class LaneTerrain {
    constructor(def = {}) {
        this.vaults = def.vaults || [];
        this.rocks = (def.rocks || []).map((r) => ({ x0: r.x0, x1: r.x1, h: r.h, rampL: r.rampL || 0, rampR: r.rampR || 0 }));
        this.pits = (def.pits || []).map((p) => ({ x0: p[0], x1: p[1] })).sort((a, b) => a.x0 - b.x0);
        // Stretches of the lane taken up by one run of touching rocks.
        this.outcrops = [];
        for (const r of [...this.rocks].sort((a, b) => a.x0 - b.x0)) {
            const last = this.outcrops[this.outcrops.length - 1];
            if (last && r.x0 <= last.x1 + 0.01) last.x1 = Math.max(last.x1, r.x1);
            else this.outcrops.push({ x0: r.x0, x1: r.x1 });
        }
    }

    /** Height of the rock under x, ignoring pits. */
    surface(x, z = 0) {
        let h = 0;
        for (const v of this.vaults) {
            if (Math.abs(x - v.x) <= v.width / 2 && Math.abs(z - v.z) <= v.depth / 2) h = Math.max(h, v.h);
        }
        for (const r of this.rocks) {
            if (x < r.x0 || x > r.x1) continue;
            let k = 1;
            if (r.rampL > 0 && x < r.x0 + r.rampL) k = (x - r.x0) / r.rampL;
            if (r.rampR > 0 && x > r.x1 - r.rampR) k = Math.min(k, (r.x1 - x) / r.rampR);
            if (r.h * k > h) h = r.h * k;
        }
        return h;
    }

    pitAt(x, pad = 0) {
        for (const p of this.pits) if (x > p.x0 - pad && x < p.x1 + pad) return p;
        return null;
    }

    /** Height the feet land on at x. */
    ground(x, z = 0) {
        return this.pitAt(x) ? PIT_FLOOR : this.surface(x, z);
    }

    vaultAhead(pos, dir) {
        return this.vaults.some((v) => {
            const distance = (v.x - pos.x) * dir - v.width / 2;
            return distance >= 0 && distance <= 0.85 && Math.abs(pos.z - v.z) <= v.depth / 2;
        });
    }

    /** The first pit whose near lip lies within `look` metres ahead of x. */
    pitAhead(x, dir, look) {
        for (const p of this.pits) {
            if (dir > 0 ? (p.x1 > x && p.x0 - x <= look) : (p.x0 < x && x - p.x1 <= look)) return p;
        }
        return null;
    }

    /** x moved out of any pit, toward `dir`, far enough from the lip to stand on. */
    safeX(x, dir, margin = 0.9) {
        for (let i = 0; i < 6; i++) {
            const p = this.pitAt(x, margin);
            if (!p) break;
            x = dir >= 0 ? p.x1 + margin : p.x0 - margin;
        }
        return x;
    }

    /** The stretch of open, level ground around x: where a fight can be held. */
    flatZone(x) {
        let x0 = -Infinity;
        let x1 = Infinity;
        for (const f of [...this.outcrops, ...this.pits]) {
            if (f.x1 <= x) x0 = Math.max(x0, f.x1);
            else if (f.x0 >= x) x1 = Math.min(x1, f.x0);
            else return null;
        }
        return { x0, x1 };
    }

    /** Every x where the ground breaks, so meshes can put a sheer face exactly there. */
    breaks() {
        const out = new Set();
        for (const p of this.pits) { out.add(p.x0); out.add(p.x1); }
        for (const r of this.rocks) {
            out.add(r.x0); out.add(r.x1);
            if (r.rampL > 0) out.add(r.x0 + r.rampL);
            if (r.rampR > 0) out.add(r.x1 - r.rampR);
        }
        return [...out].sort((a, b) => a - b);
    }
}

const ENVS = {
    // Dusk over the burned city: low sun behind the ruins on the left, cool sky fill from the front.
    showcase: {
        sunDir: V3(-0.56, 0.2, -0.8),
        sunColor: 0xffbe86, sunIntensity: 4.4,
        fillDir: V3(0.4, 0.45, 0.8), fillColor: 0xc6ceee, fillIntensity: 2.3,
        hemiSky: 0xa2acd8, hemiGround: 0x5c4c46, hemiIntensity: 1.5, envIntensity: 0.9,
        sky: { zenith: 0x25366a, horizon: 0xe8945c, ground: 0x30241e, sunColor: 0xffa860, sunStrength: 1.7, sunDisc: 30, horizonGlow: 0.7, cloudCover: 0.5, cloudLit: 0xffb890, cloudDark: 0x4a4058, cloudScale: 1.0 },
        fog: { color: 0x94786c, density: 0.008, falloff: 0.1, scatter: 0.38, sunColor: 0xffb884, floor: 0.2 },
        look: { exposure: 1.05, bloom: 0.26, bloomThreshold: 1.15, shafts: 0.6, shaftColor: 0xffb478, dofFocus: 13, dofRange: 22, dofAmount: 1.0, contrast: 1.06, saturation: 1.02, vignette: 0.55, grain: 0.016, shadowTint: [0.94, 0.97, 1.07], highlightTint: [1.05, 1.0, 0.94] },
        ground: { surround: 'burned_ground_01', lane: 'rocky_trail_02', tileA: 1 / 5.5, tileB: 1 / 4.2, tint: [1.5, 1.65, 1.9], laneTint: [0.6, 0.68, 0.8], macro: [0.62, 0.58, 0.56], macroAmt: 0.55, cliff: 'rock_boulder_dry', cliffTint: [0.6, 0.55, 0.52] },
        fire: { color: 0xff8c28, color2: 0xffe498 },
        smoke: 0x2c2628,
    },
    // Harsh clear midday in the desert.
    negev: {
        sunDir: V3(-0.52, 0.74, 0.42),
        sunColor: 0xfff1da, sunIntensity: 4.6,
        fillDir: V3(0.45, 0.35, 0.82), fillColor: 0xffeeda, fillIntensity: 1.0,
        hemiSky: 0xbcd4f2, hemiGround: 0xb49a70, hemiIntensity: 1.0, envIntensity: 0.9,
        sky: { zenith: 0x2468bc, horizon: 0xc6dbec, ground: 0xb8a888, sunColor: 0xfff4e0, sunStrength: 2.0, sunDisc: 30, horizonGlow: 0.25, cloudCover: 0.22, cloudLit: 0xffffff, cloudDark: 0xa8b4c4, cloudScale: 0.8 },
        fog: { color: 0xd4cebe, density: 0.004, falloff: 0.06, scatter: 0.35, sunColor: 0xfff0d8, floor: 0.35 },
        look: { exposure: 0.9, bloom: 0.3, bloomThreshold: 1.3, shafts: 0, shaftColor: 0xffffff, dofFocus: 22, dofRange: 70, dofAmount: 0.7, contrast: 1.08, saturation: 0.94, vignette: 0.34, grain: 0.014, shadowTint: [0.96, 0.98, 1.06], highlightTint: [1.04, 1.01, 0.96] },
        ground: { surround: 'sandy_gravel_02', lane: 'gravelly_sand', tileA: 1 / 5.0, tileB: 1 / 4.5, tint: [1.25, 1.7, 2.1], macro: [0.84, 0.74, 0.62], macroAmt: 0.5, cliff: 'rock_boulder_dry', cliffTint: [1.0, 0.82, 0.66] },
        fire: { color: 0xff8c28, color2: 0xffe498 },
        smoke: 0x4a4440,
    },
    // Cool early morning by the brook, sun still low behind the far bank.
    besor: {
        sunDir: V3(-0.66, 0.3, -0.69),
        sunColor: 0xffe0b4, sunIntensity: 3.4,
        fillDir: V3(0.4, 0.45, 0.8), fillColor: 0xd2def2, fillIntensity: 2.0,
        hemiSky: 0xb4cae6, hemiGround: 0x586044, hemiIntensity: 1.4, envIntensity: 0.95,
        sky: { zenith: 0x4c7cb8, horizon: 0xeed8bc, ground: 0x5a6048, sunColor: 0xffe2b8, sunStrength: 1.6, sunDisc: 30, horizonGlow: 0.5, cloudCover: 0.42, cloudLit: 0xfff0dc, cloudDark: 0x8a94ac, cloudScale: 1.2 },
        fog: { color: 0xbccacc, density: 0.0085, falloff: 0.2, scatter: 0.4, sunColor: 0xffe8c8, floor: 0.12 },
        look: { exposure: 1.0, bloom: 0.42, bloomThreshold: 1.15, shafts: 0.4, shaftColor: 0xffe6c0, dofFocus: 21, dofRange: 60, dofAmount: 0.8, contrast: 1.05, saturation: 1.05, vignette: 0.38, grain: 0.014, shadowTint: [0.95, 0.99, 1.05], highlightTint: [1.04, 1.01, 0.96] },
        ground: { surround: 'forrest_ground_01', lane: 'brown_mud_leaves_01', tileA: 1 / 4.5, tileB: 1 / 4.0, tint: [0.9, 1.0, 0.9], laneTint: [1.7, 1.7, 1.9], macro: [0.7, 0.8, 0.56], macroAmt: 0.5, cliff: 'rock_boulder_dry', cliffTint: [0.62, 0.66, 0.58] },
        fire: { color: 0xff8c28, color2: 0xffe498 },
        smoke: 0x4a4a4c,
    },
    // Moonlit canyon in a thunderstorm. The key light is the moon high over the camera's left shoulder.
    nightpass: {
        sunDir: V3(-0.5, 0.7, 0.4),
        skySunDir: V3(-0.34, 0.2, -0.92),
        sunColor: 0xa4bcff, sunIntensity: 2.8,
        fillDir: V3(0.4, 0.4, 0.82), fillColor: 0x7890d0, fillIntensity: 1.8,
        hemiSky: 0x5c74b4, hemiGround: 0x202636, hemiIntensity: 2.0, envIntensity: 1.6,
        sky: { zenith: 0x060914, horizon: 0x222c48, ground: 0x0a0c12, sunColor: 0x7f98d8, sunStrength: 0.5, sunDisc: 0, sunGlow: 0.6, horizonGlow: 0.2, moon: 1, moonDir: V3(-0.34, 0.2, -0.92), stars: 0.9, cloudCover: 0.6, cloudLit: 0x46547a, cloudDark: 0x0a0e18, cloudScale: 1.0 },
        fog: { color: 0x1a2338, density: 0.0085, falloff: 0.09, scatter: 0.3, sunColor: 0x4a5c88, floor: 0.25 },
        look: { exposure: 1.3, bloom: 0.6, bloomThreshold: 1.0, shafts: 0, shaftColor: 0x8fb0ff, dofFocus: 21, dofRange: 55, dofAmount: 0.75, contrast: 1.08, saturation: 0.9, vignette: 0.5, grain: 0.022, shadowTint: [0.9, 0.97, 1.14], highlightTint: [0.98, 1.0, 1.06] },
        ground: { surround: 'coast_sand_rocks_02', lane: 'rocky_trail_02', tileA: 1 / 5.0, tileB: 1 / 4.2, tint: [2.2, 2.4, 3.4], laneTint: [0.4, 0.5, 0.55], macro: [0.7, 0.72, 0.78], macroAmt: 0.5, cliff: 'rock_boulder_dry', cliffTint: [0.52, 0.56, 0.64] },
        fire: { color: 0xff8c28, color2: 0xffe498 },
        smoke: 0x20242c,
        rain: true, storm: true,
    },
    // Midday under a closed canopy: almost no sky, a few shafts of green-gold sun breaking through
    // from behind, and everything past the second row of trunks lost in dark green haze.
    thornwood: {
        sunDir: V3(-0.34, 0.8, -0.46),
        skySunDir: V3(-0.42, 0.3, -0.86),
        sunColor: 0xe2eeb0, sunIntensity: 3.4,
        fillDir: V3(0.35, 0.4, 0.85), fillColor: 0x7496a2, fillIntensity: 1.15,
        hemiSky: 0x4c6c58, hemiGround: 0x141a10, hemiIntensity: 0.9, envIntensity: 0.45,
        sky: { zenith: 0x060c09, horizon: 0x14221b, ground: 0x0a120e, sunColor: 0x8aa860, sunStrength: 0.35, sunDisc: 0, sunGlow: 0.6, horizonGlow: 0.0, cloudCover: 0.0, cloudLit: 0x2a3a2e, cloudDark: 0x060a08, cloudScale: 1.0 },
        fog: { color: 0x14221b, density: 0.024, falloff: 0.1, scatter: 0.75, sunColor: 0x52683a, floor: 0.2 },
        look: { exposure: 1.0, bloom: 0.6, bloomThreshold: 1.0, shafts: 0, shaftColor: 0xd8e8a0, dofFocus: 21, dofRange: 55, dofAmount: 0.8, contrast: 1.1, saturation: 0.92, vignette: 0.62, grain: 0.024, shadowTint: [0.88, 1.0, 0.97], highlightTint: [1.05, 1.03, 0.92] },
        ground: { surround: 'forrest_ground_01', lane: 'brown_mud_leaves_01', tileA: 1 / 4.5, tileB: 1 / 4.0, tint: [0.62, 0.68, 0.56], laneTint: [1.5, 1.45, 1.4], macro: [0.5, 0.64, 0.42], macroAmt: 0.6, cliff: 'rock_boulder_dry', cliffTint: [0.34, 0.4, 0.32] },
        fire: { color: 0xff8c28, color2: 0xffe498 },
        smoke: 0x22302a,
        mist: 0x2c4034,
        mote: 0xd2ff8a,
        wisp: 0x86ffd4,
        heroLight: 0.8,
    },
    // The last hour before dawn with no moon, in a forest that died standing. What can be seen
    // is seen by fire, by the cold glow of the fungus that has taken the wood, or not at all.
    hollow: {
        sunDir: V3(-0.3, 0.82, 0.38),
        skySunDir: V3(-0.4, 0.14, -0.9),
        sunColor: 0x7f9cc8, sunIntensity: 0.95,
        fillDir: V3(0.35, 0.4, 0.85), fillColor: 0x4c7480, fillIntensity: 0.8,
        hemiSky: 0x34505c, hemiGround: 0x0a100e, hemiIntensity: 0.85, envIntensity: 0.4,
        sky: { zenith: 0x02050a, horizon: 0x0a1418, ground: 0x04080a, sunColor: 0x3c5878, sunStrength: 0.2, sunDisc: 0, sunGlow: 0.3, horizonGlow: 0.05, stars: 0.7, cloudCover: 0.35, cloudLit: 0x16222c, cloudDark: 0x030508, cloudScale: 1.0 },
        fog: { color: 0x081216, density: 0.027, falloff: 0.1, scatter: 0.4, sunColor: 0x1c3038, floor: 0.2 },
        look: { exposure: 1.12, bloom: 0.8, bloomThreshold: 0.95, shafts: 0, shaftColor: 0x8fd8ff, dofFocus: 21, dofRange: 55, dofAmount: 0.8, contrast: 1.1, saturation: 0.95, vignette: 0.66, grain: 0.026, shadowTint: [0.86, 0.99, 1.06], highlightTint: [1.06, 1.01, 0.92] },
        ground: { surround: 'forrest_ground_01', lane: 'brown_mud_leaves_01', tileA: 1 / 4.5, tileB: 1 / 4.0, tint: [0.5, 0.58, 0.56], laneTint: [1.45, 1.45, 1.5], macro: [0.46, 0.6, 0.56], macroAmt: 0.6, cliff: 'rock_boulder_dry', cliffTint: [0.36, 0.42, 0.42] },
        fire: { color: 0xff8c28, color2: 0xffe498 },
        smoke: 0x1a2226,
        mist: 0x1c3034,
        mote: 0x7affd8,
        wisp: 0x5cf0d0,
        heroLight: 0.85,
    },
    // Twilight: the sun is gone, the sky still glows at the horizon and the camp is lit by its fires.
    camp: {
        sunDir: V3(-0.45, 0.66, 0.6),
        skySunDir: V3(0.55, -0.03, -0.83),
        sunColor: 0x94a4e0, sunIntensity: 2.2,
        fillDir: V3(0.4, 0.4, 0.82), fillColor: 0xd09a84, fillIntensity: 1.3,
        hemiSky: 0x6474b8, hemiGround: 0x3a2c2a, hemiIntensity: 1.6, envIntensity: 1.2,
        sky: { zenith: 0x0a1030, horizon: 0xb86048, ground: 0x241c1c, sunColor: 0xff7c50, sunStrength: 1.0, sunDisc: 0, horizonGlow: 0.8, stars: 0.5, cloudCover: 0.4, cloudLit: 0xa85c54, cloudDark: 0x1c1a30, cloudScale: 1.1 },
        fog: { color: 0x322c44, density: 0.0075, falloff: 0.1, scatter: 0.5, sunColor: 0xc06048, floor: 0.2 },
        look: { exposure: 1.25, bloom: 0.6, bloomThreshold: 1.05, shafts: 0, shaftColor: 0xff8a60, dofFocus: 21, dofRange: 55, dofAmount: 0.8, contrast: 1.06, saturation: 1.04, vignette: 0.5, grain: 0.02, shadowTint: [0.92, 0.96, 1.12], highlightTint: [1.07, 1.0, 0.93] },
        ground: { surround: 'gravelly_sand', lane: 'rocky_trail_02', tileA: 1 / 4.5, tileB: 1 / 4.2, tint: [0.9, 1.15, 1.5], macro: [0.76, 0.68, 0.62], macroAmt: 0.5, cliff: 'rock_boulder_dry', cliffTint: [0.6, 0.56, 0.56] },
        fire: { color: 0xff8424, color2: 0xffe08c },
        smoke: 0x2a2428,
    },
    // Blood-red dawn raking across the ramparts from the right.
    stronghold: {
        sunDir: V3(0.84, 0.27, -0.36),
        sunColor: 0xff6a42, sunIntensity: 4.0,
        fillDir: V3(-0.4, 0.45, 0.8), fillColor: 0xc4c4ea, fillIntensity: 2.1,
        hemiSky: 0x9484b0, hemiGround: 0x4a3030, hemiIntensity: 1.4, envIntensity: 0.9,
        sky: { zenith: 0x26122e, horizon: 0xf05a34, ground: 0x2a1616, sunColor: 0xff6038, sunStrength: 1.8, sunDisc: 30, horizonGlow: 0.8, cloudCover: 0.6, cloudLit: 0xff7a48, cloudDark: 0x34121e, cloudScale: 0.95 },
        fog: { color: 0x7a4844, density: 0.006, falloff: 0.08, scatter: 0.45, sunColor: 0xff7848, floor: 0.2 },
        look: { exposure: 1.0, bloom: 0.5, bloomThreshold: 1.15, shafts: 0.35, shaftColor: 0xff7848, dofFocus: 21, dofRange: 60, dofAmount: 0.8, contrast: 1.08, saturation: 1.02, vignette: 0.5, grain: 0.018, shadowTint: [0.95, 0.93, 1.08], highlightTint: [1.07, 0.99, 0.93] },
        ground: { surround: 'dry_ground_rocks', lane: 'rocky_trail_02', tileA: 1 / 5.0, tileB: 1 / 4.2, tint: [0.8, 1.0, 1.3], macro: [0.72, 0.62, 0.6], macroAmt: 0.5, cliff: 'rock_boulder_dry', cliffTint: [0.66, 0.54, 0.5] },
        fire: { color: 0xff7a20, color2: 0xffd880 },
        smoke: 0x2c2024,
    },
};
ENVS.palace = {
    ...ENVS.camp,
    sunDir: V3(-0.46, 1, -0.34),
    sunColor: 0xffe9cb, sunIntensity: 3.85,
    fillDir: V3(0.3, 0.7, 0.8), fillColor: 0xc8d8f6, fillIntensity: 1.45,
    hemiSky: 0x91a6cb, hemiGround: 0x68524a, hemiIntensity: 1.1, envIntensity: 0.62,
    heroLight: 0.66,
    mote: 0xffdfad,
    fog: { ...ENVS.camp.fog, color: 0x494355, density: 0.019, scatter: 0.13 },
    look: { ...ENVS.camp.look, exposure: 1.11, bloom: 0.34, vignette: 0.38, dofFocus: 15, dofAmount: 0.45 },
};
ENVS.ashes = {
    ...ENVS.showcase,
    sunDir: V3(-0.54, 0.36, -0.84),
    skySunDir: V3(-0.36, 0.14, -0.93),
    sunColor: 0xffc686, sunIntensity: 4.35,
    fillColor: 0xb2c6e9, fillIntensity: 1.38,
    hemiSky: 0x91a6c6, hemiGround: 0x604640, hemiIntensity: 1.15, envIntensity: 0.66, heroLight: 0.68, fighterLight: 0.9,
    sky: { ...ENVS.showcase.sky, cloudCover: 0.64, cloudDark: 0x39394e, horizon: 0xeb8951, sunDisc: 6, sunStrength: 1.25 },
    fog: { ...ENVS.showcase.fog, color: 0x75656b, density: 0.013, scatter: 0.27 },
    look: { ...ENVS.showcase.look, exposure: 1.08, bloom: 0.36, dofFocus: 15, dofRange: 48, dofAmount: 0.53, shafts: 0.26, vignette: 0.4 },
    ground: { ...ENVS.showcase.ground, laneInner: 2.3, laneOuter: 5.2, laneWobble: 1.8, tint: [1.12, 1.14, 1.22], laneTint: [0.84, 0.82, 0.83], tileB: 0.32, wagonRuts: true },
    fire: { color: 0xff7925, color2: 0xffdf86 },
    smoke: 0x241f23, mist: 0x877971,
};
// The night vigil between chapters: a clear sky full of stars, a low moon behind the warrior's
// shoulder for the rim light, and one small fire in front for everything else.
ENVS.vigil = {
    sunDir: V3(-0.5, 0.5, -0.62),
    skySunDir: V3(-0.35, 0.27, -0.9),
    sunColor: 0x9db6ff, sunIntensity: 2.3,
    fillDir: V3(0.3, 0.35, 0.9), fillColor: 0x5a6ea8, fillIntensity: 0.75,
    hemiSky: 0x3c4c86, hemiGround: 0x1c1814, hemiIntensity: 1.15, envIntensity: 1.0, fighterLight: 0.7,
    sky: { zenith: 0x040714, horizon: 0x18244a, ground: 0x07080c, sunColor: 0x8098d8, sunStrength: 0.5, sunDisc: 0, sunGlow: 0.3, horizonGlow: 0.3, moon: 0.55, moonDir: V3(-0.35, 0.27, -0.9), stars: 1.7, cloudCover: 0.2, cloudLit: 0x34426c, cloudDark: 0x080b16, cloudScale: 1.0 },
    fog: { color: 0x121a30, density: 0.011, falloff: 0.1, scatter: 0.3, sunColor: 0x44547e, floor: 0.2 },
    look: { exposure: 1.2, bloom: 0.45, bloomThreshold: 1.15, shafts: 0, shaftColor: 0x8fb0ff, dofFocus: 10, dofRange: 40, dofAmount: 0.12, contrast: 1.07, saturation: 1.0, vignette: 0.62, grain: 0.022, shadowTint: [0.9, 0.96, 1.14], highlightTint: [1.07, 1.0, 0.92] },
    ground: { surround: 'gravelly_sand', lane: 'rocky_trail_02', tileA: 1 / 4.5, tileB: 1 / 4.2, tint: [0.95, 1.1, 1.5], macro: [0.74, 0.7, 0.68], macroAmt: 0.5, cliff: 'rock_boulder_dry', cliffTint: [0.55, 0.56, 0.62] },
    fire: { color: 0xff8a28, color2: 0xffe296 },
    smoke: 0x242228,
};
// The last quiet morning in Ziklag, for the opening: the sun just over the hills behind the tents.
ENVS.homestead = {
    sunDir: V3(-0.5, 0.36, -0.78),
    skySunDir: V3(-0.27, 0.135, -0.95),
    sunColor: 0xffcf96, sunIntensity: 4.5,
    fillDir: V3(0.4, 0.45, 0.8), fillColor: 0xffe9d2, fillIntensity: 2.1,
    hemiSky: 0xbcd0ec, hemiGround: 0x94784e, hemiIntensity: 1.4, envIntensity: 0.95,
    sky: { zenith: 0x2f6cc0, horizon: 0xffcf98, ground: 0x8a7854, sunColor: 0xffd59c, sunStrength: 1.6, sunDisc: 11, sunGlow: 0.8, horizonGlow: 0.6, cloudCover: 0.46, cloudLit: 0xfff2de, cloudDark: 0x9a92ac, cloudScale: 1.1 },
    fog: { color: 0xd9c6a6, density: 0.0036, falloff: 0.1, scatter: 0.45, sunColor: 0xffdca6, floor: 0.16 },
    look: { exposure: 1.02, bloom: 0.36, bloomThreshold: 1.2, shafts: 0.42, shaftColor: 0xffdca6, dofFocus: 14, dofRange: 60, dofAmount: 0.6, contrast: 1.1, saturation: 1.14, vignette: 0.36, grain: 0.012, shadowTint: [0.96, 0.98, 1.05], highlightTint: [1.05, 1.01, 0.95] },
    ground: { surround: 'sandy_gravel_02', lane: 'gravelly_sand', tileA: 1 / 5.0, tileB: 1 / 4.5, tint: [1.3, 1.62, 1.8], macro: [0.86, 0.78, 0.6], macroAmt: 0.5, cliff: 'rock_boulder_dry', cliffTint: [1.0, 0.82, 0.66] },
    fire: { color: 0xff8424, color2: 0xffe08c },
    smoke: 0xa89c90,
};
// The same ground three days later, under the light of the first chapter that follows it.
ENVS.homeburnt = {
    ...ENVS.ashes,
    sunDir: ENVS.homestead.sunDir, skySunDir: V3(-0.27, 0.11, -0.95),
    fog: { ...ENVS.ashes.fog, density: 0.0125 },
    look: { ...ENVS.ashes.look, dofFocus: 12 },
};

/** What the places built in their own modules (village.js, vigilCamp.js) borrow from here. */
const BUILDING_KIT = { prep, trs, fbm, ridged, smooth, lerp, V3, mulberry32, mergeGeometries, PARTICLE_VERT, PARTICLE_FRAG };

// ---------------------------------------------------------------------------
// World
// ---------------------------------------------------------------------------
export class StageWorld3D {
    constructor(scene, pipeline) {
        this.scene = scene;
        this.pipeline = pipeline;
        this.renderer = pipeline.renderer;
        this.group = new THREE.Group();
        this.group.name = 'world';
        this.scene.add(this.group);

        this.sky = new SkyDome();
        this.scene.add(this.sky.mesh);

        this.fireTex = makeFireTexture();
        this.smokeTex = makeSmokeTexture();
        this.godRayTex = makeGodRayTexture();
        this.waterNormalTex = makeWaterNormalTexture();
        this.leafTex = makeLeafTexture();
        this.shaftTex = makeShaftTexture();

        // Lighting rig. The number of lights never changes at runtime: adding or
        // removing one would force every material to recompile.
        this.sunLight = new THREE.DirectionalLight(0xffffff, 3);
        this.sunLight.castShadow = true;
        this.sunLight.shadow.mapSize.set(2048, 2048);
        const sc = this.sunLight.shadow.camera;
        sc.left = -26;
        sc.right = 26;
        sc.top = 22;
        sc.bottom = -22;
        sc.near = 1;
        sc.far = 150;
        this.sunLight.shadow.bias = -0.0005;
        this.sunLight.shadow.normalBias = 0.045;
        this.scene.add(this.sunLight, this.sunLight.target);

        this.fillLight = new THREE.DirectionalLight(0xffffff, 0.6);
        this.scene.add(this.fillLight, this.fillLight.target);
        this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x444444, 0.6);
        this.scene.add(this.hemiLight);

        this.poolLights = [];
        for (let i = 0; i < POOL_LIGHTS; i++) {
            const light = new THREE.PointLight(0xff8c28, 0, 19, 1.7);
            light.position.set(0, -50, 0);
            this.scene.add(light);
            this.poolLights.push({ light, source: null, fade: 0 });
        }

        this.windUniforms = { uWindTime: { value: 0 } };
        this.waterUniforms = { uWaterTime: { value: 0 } };

        this.tex = {};
        this.models = {};
        this.preloaded = false;
        this.preloadPromise = null;
        this.q = pipeline.quality || { shadowSize: 2048, foliage: 1, anisotropy: 8 };

        this.time = 0;
        this.envName = '';
        this.env = null;
        this.stageDef = null;
        this.spikeTraps = [];
        this.resetLists();

        this.mood = 0;
        this.moodTarget = 0;
        this.base = null;
        this.lightningTimer = 3;
        this.lightningFlash = 0;
        this.shadowCenterZ = -5;
        this._sunBasis = { right: new THREE.Vector3(), up: new THREE.Vector3() };
        this._tmpColor = new THREE.Color();
        this._tmpV = new THREE.Vector3();
    }

    resetLists() {
        this.fireSources = [];
        this.statics = new Map();
        this.instances = new Map();
        this.foliageMeshes = [];
        this.smallCasters = [];      // far or small scenery: its shadows are the first to go (see QUALITY_PRESETS)
        this.particleSystems = [];
        this.disposables = [];
        this.lightningBolts = [];
        this.bannerMeshes = [];
        this.rain = null;
        this.flames = [];
        this.smokes = [];
        this.embers = [];
        this.mists = [];
        this.motes = [];
        this.wisps = [];
        this.shaftMaterial = null;
        this.heightFn = () => 0;
        this.terrain = null;
        this.envMats = {};
        this.gate = null;   // the great gate of the last chapter, when the stage has one (see greatGate)
        this.standard = null;
    }

    // -----------------------------------------------------------------------
    // Loading
    // -----------------------------------------------------------------------
    preload(onProgress) {
        if (!this.preloadPromise) this.preloadPromise = this._preload(onProgress);
        return this.preloadPromise;
    }

    async _preload(onProgress) {
        const gltfLoader = new GLTFLoader();
        const total = TEX_IDS.length * 3 + MODEL_IDS.length;
        let done = 0;
        const tick = (label) => {
            done++;
            if (onProgress) onProgress(done / total, label);
        };
        const loadTex = async (id, kind, srgb) => {
            let t;
            try {
                t = await withRetry(() => loadSurface(`${ASSET_BASE}tex/${id}/${kind}`), 3);
            } catch (err) {
                console.warn(`Environment texture missing: ${id}/${kind}`);
                const data = new Uint8Array(kind === 'nor' ? [128, 128, 255, 255] : kind === 'arm' ? [255, 230, 0, 255] : [128, 120, 110, 255]);
                t = new THREE.DataTexture(data, 1, 1);
                t.needsUpdate = true;
            }
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
            t.anisotropy = this.q.anisotropy || 8;
            tick(`Surface: ${id.replace(/_/g, ' ')}`);
            return t;
        };
        const texJobs = TEX_IDS.map(async (id) => {
            const [map, nor, arm] = await Promise.all([loadTex(id, 'diff', true), loadTex(id, 'nor', false), loadTex(id, 'arm', false)]);
            this.tex[id] = { map, nor, arm };
        });
        const modelJobs = MODEL_IDS.map(async (id) => {
            try {
                const [gltf, lod] = await Promise.all([
                    withRetry(() => gltfLoader.loadAsync(`${ASSET_BASE}models/${id}.glb`)),
                    withRetry(() => gltfLoader.loadAsync(`${ASSET_BASE}models/lod/${id}.glb`)).catch(() => null),
                ]);
                this.models[id] = this.processModel(id, gltf.scene, lod ? lod.scene : null);
            } catch (err) {
                console.warn(`Environment model missing: ${id}`, err);
                this.models[id] = null;
            }
            tick(`Scenery: ${id.replace(/_/g, ' ')}`);
        });
        await Promise.all([...texJobs, ...modelJobs]);
        this.preloaded = true;
    }

    /** Flatten a loaded model into origin-centred geometry + tuned materials ready for instancing. */
    processModel(id, root, lodRoot = null) {
        root.updateMatrixWorld(true);
        const parts = [];
        const box = new THREE.Box3();
        root.traverse((o) => {
            if (!o.isMesh) return;
            const geometry = o.geometry.clone();
            geometry.applyMatrix4(o.matrixWorld);
            geometry.computeBoundingBox();
            box.union(geometry.boundingBox);
            const material = o.material;
            const foliage = FOLIAGE_MODELS.has(id);
            if (material.transparent || material.alphaTest > 0 || /leaf|twig/i.test(material.name)) {
                material.transparent = false;
                material.alphaTest = 0.45;
                material.alphaToCoverage = true;
                material.depthWrite = true;
                material.side = THREE.DoubleSide;
            } else if (!foliage) {
                material.side = THREE.FrontSide;
            }
            material.envMapIntensity = 0.7;
            for (const t of [material.map, material.normalMap, material.roughnessMap, material.metalnessMap, material.aoMap]) {
                if (t) t.anisotropy = Math.min(4, this.q.anisotropy || 4);
            }
            if (foliage) {
                const h = 1;
                this.makeWindy(material, h, 0.02);
                material.userData.windy = true;
            }
            parts.push({ geometry, material });
        });
        const cx = (box.min.x + box.max.x) / 2;
        const cz = (box.min.z + box.max.z) / 2;
        for (const part of parts) {
            part.geometry.translate(-cx, -box.min.y, -cz);
            part.geometry.computeBoundingBox();
            part.geometry.computeBoundingSphere();
        }
        const size = new THREE.Vector3();
        box.getSize(size);
        // Tall plants sway over their real height.
        for (const part of parts) {
            if (part.material.userData.windUniform) part.material.userData.windUniform.value.set(0.012 * Math.max(1, size.y), Math.max(0.3, size.y), 1.3);
        }
        // Low-detail geometry (same materials) for small or distant instances.
        let lodParts = parts;
        if (lodRoot) {
            lodRoot.updateMatrixWorld(true);
            const geos = [];
            lodRoot.traverse((o) => {
                if (!o.isMesh) return;
                const geometry = o.geometry.clone();
                geometry.applyMatrix4(o.matrixWorld);
                geometry.translate(-cx, -box.min.y, -cz);
                geometry.computeBoundingBox();
                geometry.computeBoundingSphere();
                geos.push(geometry);
            });
            if (geos.length === parts.length) lodParts = geos.map((geometry, i) => ({ geometry, material: parts[i].material }));
        }
        return { parts, lodParts, size, foliage: FOLIAGE_MODELS.has(id) };
    }

    makeWindy(material, height, amp, freq = 1.3) {
        const uWind = { value: new THREE.Vector3(amp, height, freq) };
        material.userData.windUniform = uWind;
        material.onBeforeCompile = (shader) => {
            applyAtmosphereUniforms(shader);
            shader.uniforms.uWindTime = this.windUniforms.uWindTime;
            shader.uniforms.uWind = uWind;
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>\n${WIND_PARS}`)
                .replace('#include <begin_vertex>', WIND_VERTEX);
        };
        material.customProgramCacheKey = () => 'windy';
        return material;
    }

    // -----------------------------------------------------------------------
    // Materials
    // -----------------------------------------------------------------------
    pbr(texId, { color = 0xffffff, roughness = 1, metalness = 0, side = THREE.FrontSide, vertexColors = true, normalScale = 1, envMapIntensity = 0.8 } = {}) {
        const t = this.tex[texId] || {};
        const m = new THREE.MeshStandardMaterial({
            map: t.map || null,
            normalMap: t.nor || null,
            roughnessMap: t.arm || null,
            aoMap: t.arm || null,
            color: toColor(color),
            roughness,
            metalness,
            side,
            vertexColors,
            envMapIntensity,
        });
        m.normalScale.set(normalScale, normalScale);
        this.disposables.push(m);
        return m;
    }

    flat(color, { roughness = 0.8, metalness = 0, side = THREE.FrontSide, emissive = 0x000000, emissiveIntensity = 1, map = null } = {}) {
        const m = new THREE.MeshStandardMaterial({ color, roughness, metalness, side, emissive, emissiveIntensity, map, vertexColors: true });
        this.disposables.push(m);
        return m;
    }

    /** Named material slot for merged static scenery. */
    mat(key, factory, { cast = true, receive = true } = {}) {
        if (!this.envMats[key]) this.envMats[key] = { material: factory(), cast, receive };
        return key;
    }

    makeTerrainMaterial(g) {
        const A = this.tex[g.surround] || {};
        const B = this.tex[g.lane] || {};
        const C = this.tex[g.cliff || 'rock_boulder_dry'] || {};
        // The cliff tint is applied after the base colour, so divide the ground tint back out.
        const baseTint = toColor(g.tint);
        const cliffTint = toColor(g.cliffTint || [0.7, 0.66, 0.62]);
        cliffTint.r /= baseTint.r;
        cliffTint.g /= baseTint.g;
        cliffTint.b /= baseTint.b;
        const m = new THREE.MeshStandardMaterial({
            map: A.map || null,
            normalMap: A.nor || null,
            roughnessMap: A.arm || null,
            aoMap: A.arm || null,
            color: toColor(g.tint),
            roughness: 1,
            metalness: 0,
            vertexColors: true,
            envMapIntensity: 0.55,
        });
        const uniforms = {
            uMapB: { value: B.map || A.map || null },
            uNormalB: { value: B.nor || A.nor || null },
            uArmB: { value: B.arm || A.arm || null },
            uTile: { value: new THREE.Vector4(g.tileA, g.tileB, g.macroAmt ?? 0.5, 0) },
            uLane: { value: new THREE.Vector4(g.laneInner ?? 3.6, g.laneOuter ?? 6.4, g.laneWobble ?? 2.6, g.laneZ ?? 0.3) },
            uWet: { value: new THREE.Vector4(g.wetZ ?? 0, g.wetW ?? 1, g.wet ?? 0, 0) },
            uMacroTint: { value: toColor(g.macro ?? [0.7, 0.7, 0.7]) },
            uLaneTint: { value: toColor(g.laneTint || [1, 1, 1]) },
            uMapC: { value: C.map || A.map || null },
            uNormalC: { value: C.nor || A.nor || null },
            uArmC: { value: C.arm || A.arm || null },
            uCliff: { value: new THREE.Vector4(cliffTint.r, cliffTint.g, cliffTint.b, g.cliffTile ?? 1 / 6) },
        };
        if (g.wagonRuts) m.defines.WAGON_RUTS = 1;
        m.onBeforeCompile = (shader) => patchTerrainShader(shader, uniforms);
        m.customProgramCacheKey = () => 'terrain';
        this.disposables.push(m);
        return m;
    }

    // -----------------------------------------------------------------------
    // Scene assembly primitives
    // -----------------------------------------------------------------------
    addStatic(matKey, geometry, x) {
        const key = `${matKey}|${Math.floor(x / CHUNK)}`;
        let list = this.statics.get(key);
        if (!list) {
            list = { matKey, geos: [] };
            this.statics.set(key, list);
        }
        list.geos.push(geometry);
    }

    flushStatics() {
        for (const { matKey, geos } of this.statics.values()) {
            const slot = this.envMats[matKey];
            if (!slot || geos.length === 0) continue;
            const merged = mergeGeometries(geos, false);
            for (const g of geos) g.dispose();
            if (!merged) continue;
            merged.computeBoundingSphere();
            const mesh = new THREE.Mesh(merged, slot.material);
            mesh.castShadow = slot.cast;
            mesh.receiveShadow = slot.receive;
            mesh.matrixAutoUpdate = false;
            this.group.add(mesh);
            this.disposables.push(merged);
        }
        this.statics.clear();
    }

    /**
     * Queue one instance of a loaded model. `scale` may be a number or [sx, sy, sz].
     */
    addModel(id, x, y, z, yaw = 0, scale = 1, { shadow = true, color = null, pitch = 0, roll = 0, detail = null } = {}) {
        const model = this.models[id];
        if (!model) return;
        const sx = Array.isArray(scale) ? scale[0] : scale;
        const sy = Array.isArray(scale) ? scale[1] : scale;
        const sz = Array.isArray(scale) ? scale[2] : scale;
        const cast = shadow && z > -27;
        // Full geometry only where it covers enough of the screen to matter.
        const apparent = Math.max(model.size.x * sx, model.size.y * sy, model.size.z * sz) / Math.max(4, 13 - z);
        const full = detail === null ? apparent > 0.15 && z > -17 : detail;
        const key = `${id}|${Math.floor(x / CHUNK)}|${cast ? 1 : 0}|${full ? 1 : 0}`;
        let list = this.instances.get(key);
        if (!list) {
            list = { id, cast, full, matrices: [], colors: [], hasColor: false };
            this.instances.set(key, list);
        }
        list.matrices.push(trs(x, y, z, yaw, sx, sy, sz, pitch, roll));
        list.colors.push(color);
        if (color !== null) list.hasColor = true;
    }

    flushInstances() {
        const c = new THREE.Color();
        for (const list of this.instances.values()) {
            const model = this.models[list.id];
            if (!model) continue;
            for (const part of (list.full ? model.parts : model.lodParts)) {
                const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.matrices.length);
                for (let i = 0; i < list.matrices.length; i++) {
                    mesh.setMatrixAt(i, list.matrices[i]);
                    if (list.hasColor) mesh.setColorAt(i, c.set(list.colors[i] === null ? 0xffffff : list.colors[i]));
                }
                mesh.instanceMatrix.needsUpdate = true;
                if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
                mesh.castShadow = list.cast && (list.full || this.q.smallShadows !== false);
                if (list.cast && !list.full) this.smallCasters.push(mesh);
                mesh.receiveShadow = true;
                mesh.matrixAutoUpdate = false;
                mesh.computeBoundingSphere();
                this.group.add(mesh);
                if (model.foliage) this.foliageMeshes.push({ mesh, full: list.matrices.length, min: 0.5 });
            }
        }
        this.instances.clear();
    }

    addFire(x, y, z, scale = 1, { light = 46, smoke = true, embers = true, drift = 0.5 } = {}) {
        const n = scale >= 1.2 ? 9 : 6;
        for (let i = 0; i < n; i++) {
            this.flames.push(
                x + (this.rng() - 0.5) * 0.42 * scale, y, z + (this.rng() - 0.5) * 0.3 * scale,
                this.rng(), scale * (0.62 + this.rng() * 0.3), 1.1 + this.rng() * 0.8, drift * 0.2
            );
        }
        if (smoke) {
            const sn = scale >= 1.2 ? 5 : 3;
            for (let i = 0; i < sn; i++) {
                this.smokes.push(x, y + 0.5 * scale, z - 0.1, this.rng(), scale * (0.8 + this.rng() * 0.5), 0.2 + this.rng() * 0.12, drift);
            }
        }
        if (embers) {
            const en = scale >= 1.2 ? 12 : 6;
            for (let i = 0; i < en; i++) {
                this.embers.push(x + (this.rng() - 0.5) * 0.5 * scale, y, z + (this.rng() - 0.5) * 0.4 * scale, this.rng(), scale, 0.25 + this.rng() * 0.35, drift);
            }
        }
        if (light > 0) {
            this.fireSources.push({ x, y: y + 0.9 * scale, z: z + 0.5, intensity: light, phase: x * 1.7 + z, w: 0 });
        }
    }

    /** A rising column of smoke with no flame, for distant burning and smouldering ground. */
    addSmokeColumn(x, y, z, scale, count = 5, drift = 0.6) {
        for (let i = 0; i < count; i++) {
            this.smokes.push(x + (this.rng() - 0.5) * scale * 0.4, y, z, this.rng(), scale * (0.8 + this.rng() * 0.5), (0.1 + this.rng() * 0.06) / Math.sqrt(scale), drift);
        }
    }

    buildParticles() {
        const env = this.env;
        const fogColor = new THREE.Color(env.fog.color);
        const make = (data, define, blending, uniforms) => {
            const count = data.length / 7;
            if (count === 0) return;
            const base = new THREE.PlaneGeometry(1, 1);
            const geo = new THREE.InstancedBufferGeometry();
            geo.index = base.index;
            geo.setAttribute('position', base.attributes.position);
            geo.setAttribute('uv', base.attributes.uv);
            const origin = new Float32Array(count * 3);
            const pdata = new Float32Array(count * 4);
            for (let i = 0; i < count; i++) {
                origin.set(data.slice(i * 7, i * 7 + 3), i * 3);
                pdata.set(data.slice(i * 7 + 3, i * 7 + 7), i * 4);
            }
            geo.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(origin, 3));
            geo.setAttribute('aData', new THREE.InstancedBufferAttribute(pdata, 4));
            geo.instanceCount = count;
            const material = new THREE.ShaderMaterial({
                vertexShader: PARTICLE_VERT,
                fragmentShader: PARTICLE_FRAG,
                uniforms: {
                    uTime: { value: 0 },
                    uMap: { value: this.fireTex },
                    uHaze: { value: fogColor },
                    uHazeK: { value: env.fog.density * 1.6 },
                    ...uniforms,
                },
                defines: { [define]: 1 },
                transparent: true,
                depthWrite: false,
                blending,
                fog: false,
                toneMapped: false,
            });
            if (define === 'SMOKE' && this.envName === 'ashes') material.defines.ASH_PLUME = 1;
            const mesh = new THREE.Mesh(geo, material);
            mesh.frustumCulled = false;
            mesh.renderOrder = define === 'SMOKE' || define === 'MIST' ? 5 : 6;
            this.group.add(mesh);
            this.particleSystems.push(material);
            this.disposables.push(geo, material);
        };
        make(this.smokes, 'SMOKE', THREE.NormalBlending, {
            uColor: { value: new THREE.Color(env.smoke).multiplyScalar(this.smokeLight ?? 1) },
            uColor2: { value: new THREE.Color(env.fire.color).multiplyScalar(0.35) },
            uGain: { value: this.envName === 'ashes' ? 0.78 : 0.5 },
        });
        make(this.flames, 'FLAME', THREE.AdditiveBlending, {
            uColor: { value: new THREE.Color(env.fire.color) },
            uColor2: { value: new THREE.Color(env.fire.color2) },
            uGain: { value: 1.5 },
        });
        make(this.embers, 'EMBER', THREE.AdditiveBlending, {
            uColor: { value: new THREE.Color(env.fire.color2) },
            uColor2: { value: new THREE.Color(env.fire.color) },
            uGain: { value: 5.0 },
        });
        make(this.mists, 'MIST', THREE.NormalBlending, {
            uColor: { value: new THREE.Color(env.mist ?? env.smoke) },
            uColor2: { value: new THREE.Color(env.mist ?? env.smoke) },
            uGain: { value: 0.42 },
        });
        make(this.motes, 'MOTE', THREE.AdditiveBlending, {
            uColor: { value: new THREE.Color(env.mote ?? 0xd2ff8a) },
            uColor2: { value: new THREE.Color(env.mote ?? 0xd2ff8a) },
            uGain: { value: 3.2 },
        });
        make(this.wisps, 'MOTE', THREE.AdditiveBlending, {
            uColor: { value: new THREE.Color(env.wisp ?? 0x8affd8) },
            uColor2: { value: new THREE.Color(env.wisp ?? 0x8affd8) },
            uGain: { value: 4.2 },
        });
    }

    buildRain() {
        const count = Math.round(1100 * (0.4 + 0.6 * (this.q.foliage ?? 1)));
        const base = new THREE.PlaneGeometry(1, 1);
        const geo = new THREE.InstancedBufferGeometry();
        geo.index = base.index;
        geo.setAttribute('position', base.attributes.position);
        geo.setAttribute('uv', base.attributes.uv);
        const rnd = new Float32Array(count * 4);
        for (let i = 0; i < rnd.length; i++) rnd[i] = this.rng();
        geo.setAttribute('aRnd', new THREE.InstancedBufferAttribute(rnd, 4));
        geo.instanceCount = count;
        const material = new THREE.ShaderMaterial({
            vertexShader: RAIN_VERT,
            fragmentShader: RAIN_FRAG,
            uniforms: { uTime: { value: 0 }, uCamX: { value: 0 }, uColor: { value: new THREE.Color(0.32, 0.42, 0.62) } },
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            fog: false,
        });
        const mesh = new THREE.Mesh(geo, material);
        mesh.frustumCulled = false;
        mesh.renderOrder = 7;
        this.group.add(mesh);
        this.rain = material;
        this.disposables.push(geo, material);
    }

    // -----------------------------------------------------------------------
    // Terrain
    // -----------------------------------------------------------------------
    /** 0 inside the flat fighting lane, rising to 1 outside it. */
    laneBlend(z) {
        return Math.max(smooth(-4.3, -9.0, z), smooth(5.4, 8.5, z));
    }

    buildTerrain(x0, x1, tintFn = null) {
        const zs = [];
        let z = 17;
        const wide = this.q.ground || 1;
        let step = 0.7 * wide;
        while (z > -165) {
            zs.push(z);
            if (z < -22) step *= 1.07;
            z -= step;
        }
        const dx = 1.15 * wide;
        let xs = [];
        for (let c = 0, n = Math.ceil((x1 - x0) / dx) + 1; c < n; c++) xs.push(x0 + c * dx);
        // Pits have sheer sides: columns a finger apart at each lip keep them vertical, and one
        // exactly on the lip lets the wall be rock from its very top.
        const lips = this.terrain ? this.terrain.pits.flatMap((p) => [p.x0, p.x1]) : [];
        if (lips.length) {
            xs = xs.filter((x) => !lips.some((e) => Math.abs(x - e) < 0.3));
            for (const e of lips) xs.push(e - 0.03, e - 0.012, e, e + 0.012, e + 0.03);
            xs.sort((a, b) => a - b);
        }
        const cols = xs.length;
        const rows = zs.length;
        const pos = new Float32Array(cols * rows * 3);
        const uv = new Float32Array(cols * rows * 2);
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const nominal = xs[c];
                // A ravine's lip wanders a little along its length, except where rock stands on it.
                const lip = lips.find((e) => Math.abs(nominal - e) < 0.05);
                const x = lip === undefined || this.terrain.surface(lip - 0.05) > 0 || this.terrain.surface(lip + 0.05) > 0
                    ? nominal
                    : nominal + (fbm(zs[r] * 0.55, lip * 3.7, this.seed + 60, 2) - 0.5) * (0.26 + 0.3 * this.laneBlend(zs[r]));
                const i = r * cols + c;
                pos[i * 3] = x;
                pos[i * 3 + 1] = this.heightFn(nominal, zs[r]);
                pos[i * 3 + 2] = zs[r];
                uv[i * 2] = x;
                uv[i * 2 + 1] = zs[r];
            }
        }
        const index = new Uint32Array((cols - 1) * (rows - 1) * 6);
        let k = 0;
        for (let r = 0; r < rows - 1; r++) {
            for (let c = 0; c < cols - 1; c++) {
                const a = r * cols + c;
                const b = a + 1;
                const d = a + cols;
                const e = d + 1;
                index[k++] = a; index[k++] = b; index[k++] = d;
                index[k++] = b; index[k++] = e; index[k++] = d;
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        geo.setIndex(new THREE.BufferAttribute(index, 1));
        geo.computeVertexNormals();
        const nrm = geo.attributes.normal;
        const col = new Float32Array(cols * rows * 3);
        const cliff = new Float32Array(cols * rows);
        for (let i = 0; i < cols * rows; i++) {
            const steep = 1 - smooth(0.5, 0.86, nrm.getY(i));
            // The lane itself is kept free of the cliff texture, except down the sides of a pit.
            const onLip = lips.some((e) => Math.abs(xs[i % cols] - e) < 0.005);
            const inLane = pos[i * 3 + 1] < -0.4 ? 1 : this.laneBlend(pos[i * 3 + 2]);
            cliff[i] = onLip ? 1 : (1 - smooth(0.62, 0.9, nrm.getY(i))) * inLane;
            const base = 1 - steep * 0.2;
            const t = tintFn ? tintFn(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], steep) : 1;
            if (typeof t === 'number') {
                col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = base * t;
            } else {
                col[i * 3] = base * t[0];
                col[i * 3 + 1] = base * t[1];
                col[i * 3 + 2] = base * t[2];
            }
        }
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        geo.setAttribute('aCliff', new THREE.BufferAttribute(cliff, 1));
        geo.computeBoundingSphere();
        const mesh = new THREE.Mesh(geo, this.terrainMaterial);
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        mesh.matrixAutoUpdate = false;
        mesh.frustumCulled = false;
        this.group.add(mesh);
        this.disposables.push(geo);
        return mesh;
    }

    // -----------------------------------------------------------------------
    // Build entry points
    // -----------------------------------------------------------------------
    clear() {
        for (const child of [...this.group.children]) this.group.remove(child);
        for (const d of this.disposables) {
            if (d && d.dispose) d.dispose();
        }
        for (const b of this.lightningBolts) b.geo.dispose();
        this.spikeTraps = [];
        this.resetLists();
        for (const slot of this.poolLights) {
            slot.source = null;
            slot.light.intensity = 0;
        }
        this.mood = 0;
        this.moodTarget = 0;
        this.lightningFlash = 0;
    }

    applyEnvironment(name) {
        const env = ENVS[name] || ENVS.ashes;
        this.envName = ENVS[name] ? name : 'ashes';
        this.env = env;
        const sunDir = env.sunDir.clone().normalize();
        this.sunDir = sunDir;

        const skySun = (env.skySunDir || env.sunDir).clone().normalize();
        this.sky.configure({ ...env.sky, sunDir: skySun });
        this.sky.bakeEnvironment(this.renderer, this.scene);
        this.scene.environmentIntensity = env.envIntensity;
        this.scene.background = null;

        this.sunLight.color.setHex(env.sunColor);
        this.sunLight.intensity = env.sunIntensity;
        this.fillLight.color.setHex(env.fillColor);
        this.fillLight.intensity = env.fillIntensity;
        this.hemiLight.color.setHex(env.hemiSky);
        this.hemiLight.groundColor.setHex(env.hemiGround);
        this.hemiLight.intensity = env.hemiIntensity;
        FIGHTER_LIGHT.value = env.fighterLight ?? 0;

        this.scene.fog = new THREE.FogExp2(env.fog.color, env.fog.density);
        ATMOSPHERE.uFogSunDir.value.copy(skySun);
        ATMOSPHERE.uFogSunColor.value.setHex(env.fog.sunColor);
        ATMOSPHERE.uFogParams.value.set(env.fog.falloff, 0, env.fog.scatter, env.fog.floor);

        const look = this.pipeline.look;
        const L = env.look;
        look.exposure = L.exposure;
        look.bloom = L.bloom;
        look.bloomThreshold = L.bloomThreshold;
        look.shafts = L.shafts;
        look.shaftColor.setHex(L.shaftColor);
        look.sunDir.copy(skySun);
        look.dofFocus = L.dofFocus;
        look.dofRange = L.dofRange;
        look.dofAmount = L.dofAmount;
        look.contrast = L.contrast;
        look.saturation = L.saturation;
        look.vignette = L.vignette;
        look.grain = L.grain;
        look.shadowTint.setRGB(...L.shadowTint);
        look.highlightTint.setRGB(...L.highlightTint);

        this.base = {
            sunColor: new THREE.Color(env.sunColor),
            sunIntensity: env.sunIntensity,
            fogColor: new THREE.Color(env.fog.color),
            fogDensity: env.fog.density,
            exposure: L.exposure,
            saturation: L.saturation,
            contrast: L.contrast,
            vignette: L.vignette,
            shadowTint: new THREE.Color().setRGB(...L.shadowTint),
            hemiIntensity: env.hemiIntensity,
        };

        // Shadow frustum basis, matching how the light's shadow camera is oriented.
        const up = new THREE.Vector3(0, 1, 0);
        this._sunBasis.right.crossVectors(up, sunDir).normalize();
        this._sunBasis.up.crossVectors(sunDir, this._sunBasis.right).normalize();
    }

    beginBuild(name, seedExtra = '') {
        this.clear();
        this.applyEnvironment(name);
        this.rng = mulberry32(hashStr(`${name}:${seedExtra}`));
        this.seed = hashStr(name) & 0xffff;
        this.terrainMaterial = this.makeTerrainMaterial(this.env.ground);
        this.shadowCenterZ = -5;
        this.smokeLight = 1;
    }

    finishBuild() {
        this.flushStatics();
        this.flushInstances();
        this.buildParticles();
        if (this.env.rain) this.buildRain();
        this.applyFoliageDensity();
        this.time = 0;
        this.lightningTimer = 2.5;
        this.update(0, this.lastCamX ?? 0, {});
    }

    buildForStage(stageDef) {
        this.stageDef = stageDef;
        const env = ENVS[stageDef.env] ? stageDef.env : 'ashes';
        const minX = stageDef.minX ?? -6;
        const maxX = stageDef.maxX ?? 92;
        this.beginBuild(env, 'stage');
        this.x0 = minX - 78;
        this.x1 = maxX + 78;
        this.minX = minX;
        this.maxX = maxX;
        this.lastCamX = 0;
        this.terrain = stageDef.terrain ? new LaneTerrain(stageDef.terrain) : null;
        this[`build_${env}`]();
        for (const t of stageDef.traps || []) this.addGroundSpikeTrap(t.x, t.z ?? 0, t.phase ?? 0);
        this.finishBuild();
    }

    buildShowcase() {
        this.stageDef = null;
        this.beginBuild('showcase', 'gate');
        this.x0 = -70;
        this.x1 = 70;
        this.minX = -8;
        this.maxX = 8;
        this.lastCamX = 0;
        this.build_showcase();
        this.finishBuild();
    }

    /**
     * The night camp where the warrior keeps vigil between chapters. `variant` only moves the
     * loose scenery about, so no two nights look quite the same.
     * @returns {{kneel: THREE.Vector3, fire: THREE.Vector3, camp: VigilCamp}} where the warrior kneels, where the
     *   fire burns, and the camp itself, which has to be updated every frame
     */
    buildVigil(variant = 0) {
        this.stageDef = null;
        this.beginBuild('vigil', `night${variant}`);
        this.x0 = -112;
        this.x1 = 96;
        this.minX = -8;
        this.maxX = 8;
        this.lastCamX = 0;
        const anchors = this.build_vigil();
        this.finishBuild();
        return anchors;
    }

    /** Ziklag, for the opening: whole on its last morning, or `burnt` three days later (see village.js). */
    buildVillage(burnt = false) {
        this.stageDef = null;
        this.beginBuild(burnt ? 'homeburnt' : 'homestead');
        // One seed for both days: they are the same hills.
        this.seed = hashStr('ziklag') & 0xffff;
        this.rng = mulberry32(hashStr('ziklag:home'));
        this.x0 = -100;
        this.x1 = 100;
        this.minX = -9;
        this.maxX = 9;
        this.lastCamX = 0;
        const village = new Village(this, BUILDING_KIT, burnt);
        this.finishBuild();
        return village;
    }

    // -----------------------------------------------------------------------
    // Scenery kit
    // -----------------------------------------------------------------------
    sootTint(strength = 0.6) {
        const seed = this.seed;
        return (x, y, z) => {
            const n = fbm(x * 0.35 + z * 0.21, y * 0.45, seed + 9, 3);
            const top = smooth(0.5, 5.5, y) * 0.35;
            return 1 - strength * Math.min(1, smooth(0.38, 0.7, n) * 0.85 + top);
        };
    }

    /**
     * A ruined masonry wall: a broken top edge that mixes stepped courses with
     * diagonal collapses around a breach, optional arched doorways and windows,
     * a bevelled extrusion, loose blocks left on the top and a plinth course.
     * Texture is projected in world space.
     */
    ruinWall(matKey, x, z, len, h, yaw = 0, { thick = 0.75, broken = 0.6, doors = 0, tile = 3.2, tint = null, windows = 0, loose = true } = {}) {
        const rng = this.rng;
        const course = 0.44;
        const snap = (v) => Math.round(v / course) * course;
        const shape = new THREE.Shape();
        const doorW = 1.7;
        const doorH = 2.2;
        const doorXs = [];
        for (let d = 0; d < doors; d++) doorXs.push(len * ((d + 1) / (doors + 1)) + (rng() - 0.5) * 0.8);
        shape.moveTo(0, 0);
        for (const dxC of doorXs) {
            const a = dxC - doorW / 2;
            const b = dxC + doorW / 2;
            shape.lineTo(a, 0);
            shape.lineTo(a, doorH);
            shape.absarc(dxC, doorH, doorW / 2, Math.PI, 0, true);
            shape.lineTo(b, 0);
        }
        shape.lineTo(len, 0);
        const minAt = (px) => {
            let m = 0.9;
            for (const dxC of doorXs) if (Math.abs(px - dxC) < doorW / 2 + 0.5) m = doorH + doorW / 2 + 0.55;
            return m;
        };
        // Height profile: the wall survives near its ends and has fallen in around a breach.
        const breachAt = rng() * len;
        const breachW = len * (0.22 + rng() * 0.4);
        const profile = (px) => {
            const d = (px - breachAt) / breachW;
            return h * (1 - broken * 0.78 * Math.exp(-d * d * 2.2));
        };
        const top = [];
        let cx = len;
        let level = Math.min(h, Math.max(minAt(cx), snap(profile(cx) - rng() * broken)));
        top.push([cx, level]);
        while (cx > 0) {
            const nx = Math.max(0, cx - (0.5 + rng() * 1.0));
            let next = snap(profile(nx) + (rng() - 0.5) * 1.5 * broken);
            next = Math.min(h, Math.max(minAt(nx), minAt(nx - 0.6), next));
            if (next !== level && rng() < 0.15 + 0.4 * broken) {
                top.push([nx, next]); // diagonal collapse
            } else {
                top.push([nx, level]);
                if (next !== level) top.push([nx, next]);
            }
            level = next;
            cx = nx;
        }
        for (const [tx, ty] of top) shape.lineTo(tx, ty);
        shape.lineTo(0, 0);
        const topAt = (px) => {
            for (let i = 0; i < top.length - 1; i++) {
                const [ax, ay] = top[i];
                const [bx, by] = top[i + 1];
                if (px <= ax && px >= bx && ax !== bx) return ay + (by - ay) * ((ax - px) / (ax - bx));
            }
            return top[top.length - 1][1];
        };
        for (let w = 0; w < windows; w++) {
            const wx = len * ((w + 0.5) / windows) + (rng() - 0.5) * 0.5;
            const wy = 2.5 + rng() * 0.5;
            if (doorXs.some((dxC) => Math.abs(dxC - wx) < 1.6)) continue;
            if (Math.min(topAt(wx - 0.6), topAt(wx), topAt(wx + 0.6)) < wy + 1.75) continue;
            const hole = new THREE.Path();
            hole.moveTo(wx - 0.32, wy);
            hole.lineTo(wx + 0.32, wy);
            hole.lineTo(wx + 0.32, wy + 0.8);
            hole.absarc(wx, wy + 0.8, 0.32, 0, Math.PI, false);
            hole.lineTo(wx - 0.32, wy);
            shape.holes.push(hole);
        }
        const geo = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: true, bevelSize: 0.045, bevelThickness: 0.045, bevelSegments: 1, steps: 1, curveSegments: 6 });
        geo.translate(-len / 2, -0.15, -thick / 2);
        const ex = Math.cos(yaw) * len / 2;
        const ez = -Math.sin(yaw) * len / 2;
        const y = Math.min(this.heightFn(x, z), this.heightFn(x - ex, z - ez), this.heightFn(x + ex, z + ez)) - 0.12;
        const wallM = trs(x, y, z, yaw);
        this.addStatic(matKey, prep(geo, wallM, tile, tint), x);
        if (!loose) return;
        // Plinth course along the foot of the wall
        if (doors === 0) {
            const plinth = new THREE.BoxGeometry(len + 0.12, 0.5, thick + 0.2);
            plinth.translate(0, 0.1, 0);
            this.addStatic(matKey, prep(plinth, wallM, tile, tint), x);
        }
        // Blocks left balanced on the broken top
        const n = Math.round(len / 2.2);
        for (let i = 0; i < n; i++) {
            const px = 0.4 + rng() * (len - 0.8);
            const bw = 0.45 + rng() * 0.5;
            const bh = 0.3 + rng() * 0.16;
            const ty = Math.min(topAt(px - bw * 0.4), topAt(px + bw * 0.4));
            if (Math.abs(topAt(px - bw * 0.4) - topAt(px + bw * 0.4)) > 0.3) continue;
            const blockGeo = new THREE.BoxGeometry(bw, bh, thick * (0.7 + rng() * 0.45));
            const local = trs(px - len / 2, ty - 0.15 + bh / 2 - 0.02, (rng() - 0.5) * 0.12, (rng() - 0.5) * 0.5, 1, 1, 1, 0, (rng() - 0.5) * 0.12);
            this.addStatic(matKey, prep(blockGeo, wallM.clone().multiply(local), tile, tint), x);
        }
    }

    /** The roofless shell of a building: four ruined walls round a rectangle. */
    shell(matKey, x, z, w, d, h, opts = {}) {
        const rng = this.rng;
        const o = { broken: 0.7, thick: 0.8, ...opts };
        this.ruinWall(matKey, x, z + d / 2, w, h * (0.8 + rng() * 0.2), 0, { ...o, doors: rng() < 0.6 ? 1 : 0, windows: Math.round(w / 3.2) });
        this.ruinWall(matKey, x, z - d / 2, w, h, 0, { ...o, windows: Math.round(w / 3.2), loose: false });
        this.ruinWall(matKey, x - w / 2 + o.thick / 2, z, d, h * (0.75 + rng() * 0.25), Math.PI / 2, { ...o, windows: 1 });
        this.ruinWall(matKey, x + w / 2 - o.thick / 2, z, d, h * (0.75 + rng() * 0.25), Math.PI / 2, { ...o, windows: 1 });
    }

    pillar(matKey, x, z, h, r = 0.42, { broken = false, tile = 2.6, tint = null } = {}) {
        const rng = this.rng;
        const y = this.heightFn(x, z);
        const shaft = new THREE.CylinderGeometry(r * 0.88, r, h, 14, 1, false);
        const uvA = shaft.attributes.uv;
        for (let i = 0; i < uvA.count; i++) uvA.setXY(i, uvA.getX(i) * (6.283 * r) / tile * 2, uvA.getY(i) * h / tile);
        this.addStatic(matKey, prep(shaft, trs(x, y + h / 2 + 0.3, z, rng() * 6.28)), x);
        this.addStatic(matKey, prep(new THREE.BoxGeometry(r * 2.7, 0.34, r * 2.7), trs(x, y + 0.15, z, 0), tile, tint), x);
        if (!broken) {
            this.addStatic(matKey, prep(new THREE.BoxGeometry(r * 2.5, 0.3, r * 2.5), trs(x, y + h + 0.44, z, 0), tile, tint), x);
        } else {
            const cap = new THREE.CylinderGeometry(r * 0.3, r * 0.86, 0.5, 9, 1, false);
            this.addStatic(matKey, prep(cap, trs(x + 0.05, y + h + 0.5, z, rng() * 6, 1, 1, 1, 0.25, 0.2), tile, tint), x);
        }
    }

    /** A fallen or leaning squared block / beam. */
    block(matKey, x, z, sx, sy, sz, yaw = 0, { pitch = 0, roll = 0, tile = 3.0, tint = null, lift = 0 } = {}) {
        const geo = new THREE.BoxGeometry(sx, sy, sz, 2, 2, 2);
        const p = geo.attributes.position;
        const seed = this.seed + Math.floor(x * 13 + z * 7);
        for (let i = 0; i < p.count; i++) {
            const j = 0.035 * Math.min(sx, sy, sz) * 2.2;
            p.setXYZ(i,
                p.getX(i) + (hash2(i, 1, seed) - 0.5) * j,
                p.getY(i) + (hash2(i, 2, seed) - 0.5) * j,
                p.getZ(i) + (hash2(i, 3, seed) - 0.5) * j);
        }
        const flatGeo = geo.toNonIndexed();
        flatGeo.computeVertexNormals();
        geo.dispose();
        const y = this.heightFn(x, z) + sy * 0.42 + lift;
        this.addStatic(matKey, prep(flatGeo, trs(x, y, z, yaw, 1, 1, 1, pitch, roll), tile, tint), x);
    }

    rubble(x, z, count, spread, color = null, scale = 1) {
        const rng = this.rng;
        for (let i = 0; i < count; i++) {
            const a = rng() * 6.283;
            const r = Math.sqrt(rng()) * spread;
            const px = x + Math.cos(a) * r;
            const pz = z + Math.sin(a) * r * 0.6;
            if (pz > -3.9 && pz < 4.3) continue;
            const id = rng() < 0.5 ? 'namaqualand_boulder_05' : rng() < 0.5 ? 'namaqualand_boulders_01' : 'namaqualand_rocks_01';
            const s = (0.35 + rng() * 0.65) * scale;
            this.addModel(id, px, this.heightFn(px, pz) - 0.06 * s, pz, rng() * 6.283, s, { color, shadow: s > 0.6 });
        }
    }

    tent(x, z, r, h, clothKey, yaw = 0) {
        const rng = this.rng;
        const y = this.heightFn(x, z);
        const seg = 12;
        const geo = new THREE.ConeGeometry(r, h, seg, 4, true, 0.45, Math.PI * 2 - 0.9);
        const p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) {
            const py = p.getY(i);
            const t = 1 - (py + h / 2) / h; // 0 at apex, 1 at hem
            const ang = Math.atan2(p.getZ(i), p.getX(i));
            const sag = 1 - 0.11 * Math.sin(t * Math.PI) * (0.6 + 0.4 * Math.cos(ang * 6));
            const flare = 1 + 0.06 * Math.cos(ang * 6) * t;
            p.setX(i, p.getX(i) * sag * flare);
            p.setZ(i, p.getZ(i) * sag * flare);
        }
        geo.computeVertexNormals();
        const uvA = geo.attributes.uv;
        for (let i = 0; i < uvA.count; i++) uvA.setXY(i, uvA.getX(i) * 6, uvA.getY(i) * 2);
        this.addStatic(clothKey, prep(geo, trs(x, y + h / 2 - 0.05, z, yaw + Math.PI / 2 + 0.45), 0, (px, py) => 0.55 + 0.45 * smooth(0, h * 0.8, py - y)), x);
        // Centre pole and finial
        const pole = new THREE.CylinderGeometry(0.05, 0.06, h + 0.7, 6);
        this.addStatic('wood', prep(pole, trs(x, y + (h + 0.7) / 2, z, 0), 1.2), x);
        // Guy-rope stakes
        for (let i = 0; i < 5; i++) {
            const a = rng() * 6.283;
            const sx = x + Math.cos(a) * (r + 0.5);
            const sz = z + Math.sin(a) * (r + 0.5);
            if (sz > -3.9) continue;
            this.addStatic('wood', prep(new THREE.CylinderGeometry(0.03, 0.04, 0.5, 5), trs(sx, this.heightFn(sx, sz) + 0.2, sz, 0, 1, 1, 1, 0.3, 0.2), 1.2), sx);
        }
    }

    palisade(x0, x1, z, { h = 2.9, gapEvery = 0, wobble = 0.25 } = {}) {
        const rng = this.rng;
        let x = x0;
        let n = 0;
        while (x < x1) {
            const r = 0.15 + rng() * 0.05;
            const hh = h * (0.86 + rng() * 0.28);
            n++;
            if (gapEvery && n % gapEvery > gapEvery - 5) {
                x += r * 2;
                continue;
            }
            const pz = z + (rng() - 0.5) * wobble;
            const y = this.heightFn(x, pz) - 0.2;
            const lean = (rng() - 0.5) * 0.09;
            const stake = new THREE.CylinderGeometry(r * 0.86, r, hh, 6, 1);
            const uvA = stake.attributes.uv;
            for (let i = 0; i < uvA.count; i++) uvA.setXY(i, uvA.getX(i) * 0.6 + n * 0.37, uvA.getY(i) * hh / 2.2);
            const tip = new THREE.ConeGeometry(r * 0.86, 0.42, 6, 1);
            tip.translate(0, hh / 2 + 0.21, 0);
            const merged = mergeGeometries([stake, tip], false);
            this.addStatic('wood', prep(merged, trs(x, y + hh / 2, pz, rng() * 6, 1, 1, 1, lean, lean * 0.7), 0, (px, py) => 0.55 + 0.45 * smooth(0, 1.4, py - y)), x);
            x += r * 2 + 0.015;
        }
    }

    /** Crenellated curtain wall along X. */
    fortWall(matKey, x0, x1, z, h, { thick = 1.5, tile = 3.4, tint = null, broken = 0 } = {}) {
        const rng = this.rng;
        const shape = new THREE.Shape();
        const len = x1 - x0;
        shape.moveTo(0, 0);
        shape.lineTo(len, 0);
        let cx = len;
        let up = true;
        shape.lineTo(cx, h + 0.75);
        while (cx > 0) {
            const w = Math.min(cx, up ? 0.95 : 0.7);
            cx -= w;
            let top = up ? h + 0.75 : h;
            if (broken && rng() < broken) top = h - 0.44 * Math.ceil(rng() * 3);
            shape.lineTo(cx + w, top);
            shape.lineTo(cx, top);
            up = !up;
        }
        shape.lineTo(0, 0);
        const geo = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1, steps: 1 });
        geo.translate(0, -0.3, -thick / 2);
        const segs = Math.max(1, Math.round(len / CHUNK));
        // One extrusion per wall run; it lands in the chunk of its centre.
        this.addStatic(matKey, prep(geo, trs(x0, this.heightFn((x0 + x1) / 2, z), z, 0), tile, tint), (x0 + x1) / 2 + segs * 0);
    }

    tower(matKey, x, z, w, h, { tile = 3.4, tint = null, taper = 0.9 } = {}) {
        const y = this.heightFn(x, z) - 0.4;
        const tw = w * taper;
        const body = new THREE.BoxGeometry(w, h, w);
        const bp = body.attributes.position;
        for (let i = 0; i < bp.count; i++) {
            if (bp.getY(i) > 0) bp.setXYZ(i, bp.getX(i) * taper, bp.getY(i), bp.getZ(i) * taper);
        }
        body.computeVertexNormals();
        this.addStatic(matKey, prep(body, trs(x, y + h / 2, z, 0), tile, tint), x);
        // Footing, string course and overhanging parapet
        this.addStatic(matKey, prep(new THREE.BoxGeometry(w + 0.5, 1.0, w + 0.5), trs(x, y + 0.5, z, 0), tile, tint), x);
        const mid = lerp(w, tw, 0.6);
        this.addStatic(matKey, prep(new THREE.BoxGeometry(mid + 0.24, 0.26, mid + 0.24), trs(x, y + h * 0.6, z, 0), tile, tint), x);
        this.addStatic(matKey, prep(new THREE.BoxGeometry(tw + 0.6, 0.5, tw + 0.6), trs(x, y + h + 0.05, z, 0), tile, tint), x);
        const n = Math.max(3, Math.round(tw / 1.1)) | 1;
        const span = tw + 0.5;
        for (let s = 0; s < 4; s++) {
            for (let i = 0; i < n; i++) {
                if (i % 2) continue;
                const t = (i + 0.5) / n - 0.5;
                const off = tw / 2 + 0.12;
                const mx = s < 2 ? t * span : (s === 2 ? -off : off);
                const mz = s < 2 ? (s === 0 ? off : -off) : t * span;
                const merlon = new THREE.BoxGeometry(s < 2 ? span / n : 0.42, 0.9, s < 2 ? 0.42 : span / n);
                this.addStatic(matKey, prep(merlon, trs(x + mx, y + h + 0.72, z + mz, 0), tile, tint), x);
            }
        }
        // Arrow slits
        for (const fy of [0.36, 0.78]) {
            const slit = new THREE.BoxGeometry(0.2, 1.2, 0.1);
            this.addStatic('dark', prep(slit, trs(x, y + h * fy, z + lerp(w, tw, fy) / 2 + 0.012, 0)), x);
        }
    }

    brazier(x, z, { scale = 1, light = 50, lift = 0 } = {}) {
        const y = this.heightFn(x, z) + lift;
        const s = scale;
        for (let i = 0; i < 3; i++) {
            const a = (i / 3) * 6.283 + 0.4;
            const leg = new THREE.CylinderGeometry(0.03 * s, 0.035 * s, 1.35 * s, 5);
            this.addStatic('iron', prep(leg, trs(x + Math.cos(a) * 0.2 * s, y + 0.62 * s, z + Math.sin(a) * 0.2 * s, -a, 1, 1, 1, 0, 0.3)), x);
        }
        const bowl = new THREE.CylinderGeometry(0.48 * s, 0.24 * s, 0.3 * s, 12, 1, false);
        this.addStatic('iron', prep(bowl, trs(x, y + 1.32 * s, z, 0)), x);
        const coals = new THREE.CylinderGeometry(0.42 * s, 0.42 * s, 0.05, 10);
        this.addStatic('ember', prep(coals, trs(x, y + 1.47 * s, z, 0)), x);
        this.addFire(x, y + 1.42 * s, z, 0.85 * s, { light });
    }

    bonfire(x, z, scale = 1.5, light = 60) {
        const y = this.heightFn(x, z);
        this.addModel('stone_fire_pit', x, y - 0.02, z, this.rng() * 6.28, scale * 0.95);
        for (let i = 0; i < 5; i++) {
            const a = (i / 5) * 6.283 + this.rng();
            const log = new THREE.CylinderGeometry(0.07 * scale, 0.09 * scale, 1.25 * scale, 6);
            const uvA = log.attributes.uv;
            for (let k = 0; k < uvA.count; k++) uvA.setXY(k, uvA.getX(k) * 0.4, uvA.getY(k) * 0.6);
            this.addStatic('char', prep(log, trs(x + Math.cos(a) * 0.24 * scale, y + 0.5 * scale, z + Math.sin(a) * 0.24 * scale, -a, 1, 1, 1, 0, 0.62)), x);
        }
        const coals = new THREE.CylinderGeometry(0.5 * scale, 0.55 * scale, 0.1, 10);
        this.addStatic('ember', prep(coals, trs(x, y + 0.14, z, 0)), x);
        this.addFire(x, y + 0.2, z, scale, { light });
    }

    banner(x, z, h, bannerMat, yaw = 0) {
        const y = this.heightFn(x, z);
        const pole = new THREE.CylinderGeometry(0.045, 0.06, h, 6);
        const uvA = pole.attributes.uv;
        for (let k = 0; k < uvA.count; k++) uvA.setXY(k, uvA.getX(k) * 0.3, uvA.getY(k) * h / 2);
        this.addStatic('wood', prep(pole, trs(x, y + h / 2, z, 0)), x);
        const bar = new THREE.CylinderGeometry(0.03, 0.03, 1.0, 5);
        this.addStatic('wood', prep(bar, trs(x + Math.cos(yaw) * 0.42, y + h - 0.12, z - Math.sin(yaw) * 0.42, yaw, 1, 1, 1, 0, Math.PI / 2)), x);
        const cloth = new THREE.PlaneGeometry(0.84, 2.1, 5, 10);
        cloth.translate(0.44, -1.05, 0);
        const mesh = new THREE.Mesh(cloth, bannerMat);
        mesh.position.set(x, y + h - 0.14, z);
        mesh.rotation.y = yaw;
        mesh.castShadow = true;
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
        this.group.add(mesh);
        this.disposables.push(cloth);
        return mesh;
    }

    makeBannerMaterial(field, device) {
        const tex = makeBannerTexture(field, device);
        const m = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.92, metalness: 0 });
        const uWind = { value: new THREE.Vector3(0.11, 1, 2.2) };
        m.onBeforeCompile = (shader) => {
            applyAtmosphereUniforms(shader);
            shader.uniforms.uWindTime = this.windUniforms.uWindTime;
            shader.uniforms.uWind = uWind;
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>\n${WIND_PARS}`)
                .replace('#include <begin_vertex>', /* glsl */ `
#include <begin_vertex>
{
    vec3 wOrigin = modelMatrix[3].xyz;
    float wHang = clamp( -position.y / 2.1, 0.0, 1.0 );
    float wPhase = wOrigin.x * 0.7 + wOrigin.z * 0.3;
    transformed.z += sin( uWindTime * uWind.z + wPhase + position.y * 2.6 + position.x * 1.5 ) * uWind.x * ( 0.35 + wHang );
    transformed.x += sin( uWindTime * uWind.z * 0.6 + wPhase ) * uWind.x * 0.5 * wHang;
}`);
        };
        m.customProgramCacheKey = () => 'banner';
        this.disposables.push(m, tex);
        return m;
    }

    lootPile(x, z, n = 6, spread = 1.3) {
        const rng = this.rng;
        for (let i = 0; i < n; i++) {
            const px = x + (rng() - 0.5) * spread * 2;
            const pz = z + (rng() - 0.5) * spread;
            if (pz > -3.9 && pz < 4.3) continue;
            const y = this.heightFn(px, pz);
            const k = rng();
            if (k < 0.3) this.addModel('wooden_crate_02', px, y, pz, rng() * 6.28, 1.1 + rng() * 0.4);
            else if (k < 0.55) this.addModel('wine_barrel_01', px, y, pz, rng() * 6.28, 1.0 + rng() * 0.2);
            else if (k < 0.8) this.addModel('ceramic_vase_03', px, y, pz, rng() * 6.28, 1.5 + rng() * 0.9);
            else this.addModel('wicker_basket_01', px, y, pz, rng() * 6.28, 1.8 + rng() * 0.8);
        }
    }

    /**
     * Instanced grass / reed clumps with vertex-shader wind.
     * `place(i)` returns [x, z] or null; colours are per-instance tints.
     */
    grassField(count, place, { height = 0.55, width = 0.02, blades = 12, colorA = 0x6a7a3a, colorB = 0x9aa85a, tip = 1.15, amp = 0.09, spread = 0.26, min = 0.35 } = {}) {
        const rng = this.rng;
        // One clump: thin tapered blades in three segments, curving outward.
        const pos = [];
        const uv = [];
        const col = [];
        const nor = [];
        const idx = [];
        const geoRng = mulberry32(4242 + Math.round(height * 100));
        for (let b = 0; b < blades; b++) {
            const a = geoRng() * 6.283;
            const lean = 0.12 + geoRng() * 0.5;
            const bh = height * (0.45 + geoRng() * 0.7);
            const r = spread * Math.sqrt(geoRng());
            const ro = geoRng() * 6.283;
            const ox = Math.cos(ro) * r;
            const oz = Math.sin(ro) * r;
            const wv = width * (0.7 + geoRng() * 0.6);
            const dxw = Math.cos(a + 1.57) * wv;
            const dzw = Math.sin(a + 1.57) * wv;
            const lx = Math.cos(a) * lean * bh;
            const lz = Math.sin(a) * lean * bh;
            const base = pos.length / 3;
            const shade = 0.75 + geoRng() * 0.5;
            // t along the blade, k = outward bend (quadratic), wk = width factor
            for (const [t, wk] of [[0, 1], [0.4, 0.8], [0.75, 0.5]]) {
                const k = t * t;
                for (const side of [-1, 1]) {
                    pos.push(ox + lx * k + dxw * wk * side, bh * t, oz + lz * k + dzw * wk * side);
                    uv.push(side * 0.5 + 0.5, t);
                    const c = (0.3 + t * (tip - 0.3)) * shade;
                    col.push(c, c, c);
                    nor.push(lx * 0.5, 1, lz * 0.5);
                }
            }
            pos.push(ox + lx, bh, oz + lz);
            uv.push(0.5, 1);
            col.push(tip * shade, tip * shade, tip * shade);
            nor.push(lx * 0.5, 1, lz * 0.5);
            idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2,
                base + 2, base + 3, base + 4, base + 3, base + 5, base + 4,
                base + 4, base + 5, base + 6);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
        geo.setIndex(idx);
        geo.normalizeNormals();
        const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0, side: THREE.DoubleSide, vertexColors: true, envMapIntensity: 0.4 });
        this.makeWindy(material, height, amp, 1.7);
        this.disposables.push(geo, material);

        const chunks = new Map();
        const cA = new THREE.Color(colorA);
        const cB = new THREE.Color(colorB);
        for (let i = 0; i < count; i++) {
            const pt = place(i);
            if (!pt) continue;
            const [x, z, sMul = 1] = pt;
            const key = Math.floor(x / CHUNK);
            let list = chunks.get(key);
            if (!list) {
                list = { m: [], c: [] };
                chunks.set(key, list);
            }
            const s = (0.7 + rng() * 0.7) * sMul;
            list.m.push(trs(x, this.heightFn(x, z) - 0.02, z, rng() * 6.283, s, s * (0.8 + rng() * 0.5), s));
            list.c.push(new THREE.Color().lerpColors(cA, cB, rng()).multiplyScalar(0.8 + rng() * 0.4));
        }
        for (const list of chunks.values()) {
            const mesh = new THREE.InstancedMesh(geo, material, list.m.length);
            for (let i = 0; i < list.m.length; i++) {
                mesh.setMatrixAt(i, list.m[i]);
                mesh.setColorAt(i, list.c[i]);
            }
            mesh.instanceMatrix.needsUpdate = true;
            mesh.instanceColor.needsUpdate = true;
            mesh.castShadow = false;
            mesh.receiveShadow = true;
            mesh.matrixAutoUpdate = false;
            mesh.computeBoundingSphere();
            this.group.add(mesh);
            this.foliageMeshes.push({ mesh, full: list.m.length, min });
        }
    }

    /** Scatter helper: calls cb(x, z, y) for `count` seeded points in a rectangle outside the lane. */
    scatter(count, x0, x1, z0, z1, cb) {
        const rng = this.rng;
        for (let i = 0; i < count; i++) {
            const x = lerp(x0, x1, rng());
            const z = lerp(z0, z1, rng());
            if (z > -3.9 && z < 4.4) continue;
            cb(x, z, this.heightFn(x, z), i);
        }
    }

    // ---- Forest kit ----------------------------------------------------------
    /**
     * A standing forest trunk: an irregular tapered column with buttress roots flaring at its
     * foot. It starts below the soil so a slope never shows a gap, and has no top: the canopy
     * and the frame hide it.
     */
    trunk(matKey, x, z, h, r, { lean = 0, leanYaw = 0, radial = 12, tint = null, flare = 1, tile = 2.2 } = {}) {
        const seed = this.seed + Math.floor(x * 31 + z * 17);
        const sink = 0.6;
        // Rings are packed near the foot, where the roots give the outline its shape.
        const levels = radial >= 9 ? [0, 0.3, 0.6, 0.95, 1.4, 2.1, 3.2, 5, 8, 12, 17] : [0, 0.6, 1.6, 4, 9, 16];
        const ys = levels.filter((l) => l < h - 0.5);
        ys.push(h);
        const lobes = 3 + Math.floor(hash2(1, 2, seed) * 3);
        const lobePhase = hash2(3, 4, seed) * 6.283;
        const rep = Math.max(1, Math.round((6.283 * r) / tile));
        const cols = radial + 1;
        const pos = [];
        const uv = [];
        for (let j = 0; j < ys.length; j++) {
            const y = ys[j];
            const t = y / h;
            const above = Math.max(0, y - sink);
            const foot = Math.exp(-above / (0.5 + r * 0.9)) * flare;
            const bend = lean * above * (0.6 + 0.4 * t);
            const cx = Math.cos(leanYaw) * bend + (fbm(y * 0.21, seed * 0.13, seed, 2) - 0.5) * r * 1.1;
            const cz = Math.sin(leanYaw) * bend + (fbm(y * 0.19, seed * 0.29, seed + 5, 2) - 0.5) * r * 1.1;
            for (let i = 0; i < cols; i++) {
                const a = (i / radial) * 6.283;
                const lobe = Math.pow(0.5 + 0.5 * Math.cos(a * lobes + lobePhase), 2);
                const rough = 0.9 + 0.22 * hash2(i % radial, j, seed + 9);
                const rr = r * (1 - 0.38 * t) * rough * (1 + foot * (0.35 + 1.5 * lobe));
                pos.push(Math.cos(a) * rr + cx, y, Math.sin(a) * rr + cz);
                uv.push((i / radial) * rep, y / tile);
            }
        }
        const idx = [];
        for (let j = 0; j < ys.length - 1; j++) {
            for (let i = 0; i < radial; i++) {
                const a = j * cols + i;
                const c = a + cols;
                idx.push(a, c, a + 1, a + 1, c, c + 1);
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        // The first and last column are the same edge: give them one normal so no seam shows.
        const n = geo.attributes.normal;
        for (let j = 0; j < ys.length; j++) {
            const a = j * cols;
            const b = a + radial;
            _p.set(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
            n.setXYZ(a, _p.x, _p.y, _p.z);
            n.setXYZ(b, _p.x, _p.y, _p.z);
        }
        const flat = prep(geo, trs(x, this.heightFn(x, z) - sink, z), 0, tint);
        if (flat !== geo) geo.dispose();
        this.addStatic(matKey, flat, x);
    }

    /** A tapering tube along a list of points: surface roots, hanging vines, fallen boughs. */
    limb(matKey, points, r0, r1, { radial = 5, tint = null, tile = 1.6 } = {}) {
        const curve = new THREE.CatmullRomCurve3(points);
        const segs = Math.max(4, points.length * 3);
        const geo = new THREE.TubeGeometry(curve, segs, 1, radial, false);
        const p = geo.attributes.position;
        const uvA = geo.attributes.uv;
        const len = curve.getLength();
        for (let i = 0; i <= segs; i++) {
            const t = i / segs;
            curve.getPointAt(t, _p);
            const rr = lerp(r0, r1, t);
            for (let k = 0; k <= radial; k++) {
                const v = i * (radial + 1) + k;
                p.setXYZ(v, _p.x + (p.getX(v) - _p.x) * rr, _p.y + (p.getY(v) - _p.y) * rr, _p.z + (p.getZ(v) - _p.z) * rr);
                uvA.setXY(v, (k / radial) * 2, (t * len) / tile);
            }
        }
        geo.computeVertexNormals();
        const flat = prep(geo, null, 0, tint);
        if (flat !== geo) geo.dispose();
        this.addStatic(matKey, flat, points[0].x);
    }

    /**
     * Canopy foliage: instanced clumps of crossed leaf cards.
     * @param {Array<{x:number,y:number,z:number,s:number,yaw?:number,pitch?:number,roll?:number,tone?:number}>} list
     * @param {object} o `flat` lays single cards level (an overhead layer that only exists to cast dapple)
     */
    leafClumps(list, { cast = true, flat = false, color = 0x1a2a17 } = {}) {
        if (!list.length) return;
        let geo;
        if (flat) {
            geo = new THREE.PlaneGeometry(1, 1);
            geo.rotateX(-Math.PI / 2);
        } else {
            const a = new THREE.PlaneGeometry(1, 1);
            const b = new THREE.PlaneGeometry(1, 1);
            b.rotateY(1.15);
            const c = new THREE.PlaneGeometry(1, 1);
            c.rotateX(-1.1);
            geo = mergeGeometries([a, b, c], false);
            a.dispose();
            b.dispose();
            c.dispose();
        }
        const material = new THREE.MeshStandardMaterial({
            map: this.leafTex, color, alphaTest: 0.42, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.9, metalness: 0, envMapIntensity: 0.25,
        });
        if (!flat) this.makeWindy(material, 0.5, 0.012, 0.9);
        this.disposables.push(geo, material);
        const chunks = new Map();
        for (const it of list) {
            const key = Math.floor(it.x / CHUNK);
            let l = chunks.get(key);
            if (!l) {
                l = [];
                chunks.set(key, l);
            }
            l.push(it);
        }
        const col = new THREE.Color();
        for (const l of chunks.values()) {
            const mesh = new THREE.InstancedMesh(geo, material, l.length);
            for (let i = 0; i < l.length; i++) {
                const it = l[i];
                mesh.setMatrixAt(i, trs(it.x, it.y, it.z, it.yaw || 0, it.s, it.s, it.s, it.pitch || 0, it.roll || 0));
                mesh.setColorAt(i, col.setScalar(it.tone ?? 1));
            }
            mesh.instanceMatrix.needsUpdate = true;
            mesh.instanceColor.needsUpdate = true;
            mesh.castShadow = cast;
            mesh.receiveShadow = !flat;
            mesh.matrixAutoUpdate = false;
            mesh.computeBoundingSphere();
            this.group.add(mesh);
        }
    }

    /**
     * Beams of sun coming down through gaps in the canopy, one camera-facing sheet per beam
     * lying along the sun direction. `beams` are landing points on the ground: {x, z, w}.
     */
    lightShafts(beams, { top = 15, color = [0.95, 1.0, 0.62], strength = 0.34 } = {}) {
        if (!beams.length) return;
        const pos = [];
        const uv = [];
        const idx = [];
        const axis = this.sunDir;
        const toCam = new THREE.Vector3(0, 0.24, 0.97);
        const wide = new THREE.Vector3().crossVectors(axis, toCam).normalize();
        for (const b of beams) {
            const y = this.heightFn(b.x, b.z) - 0.1;
            const run = (top - y) / axis.y;
            const base = pos.length / 3;
            const hw = b.w / 2;
            for (const [k, v] of [[0, 0], [run, 1]]) {
                const cx = b.x + axis.x * k;
                const cy = y + axis.y * k;
                const cz = b.z + axis.z * k;
                pos.push(cx - wide.x * hw, cy - wide.y * hw, cz - wide.z * hw, cx + wide.x * hw, cy + wide.y * hw, cz + wide.z * hw);
                uv.push(0, v, 1, v);
            }
            idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setIndex(idx);
        const material = new THREE.MeshBasicMaterial({
            map: this.shaftTex, color: new THREE.Color(color[0], color[1], color[2]).multiplyScalar(strength),
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geo, material);
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        mesh.renderOrder = 4;
        this.group.add(mesh);
        this.shaftMaterial = material;
        this.disposables.push(geo, material);
    }

    stdMaterials(stoneTex, stoneColor, { woodColor = [2.3, 2.05, 1.8] } = {}) {
        this.mat('stone', () => this.pbr(stoneTex, { color: stoneColor, normalScale: 1.0 }));
        this.mat('wood', () => this.pbr('weathered_planks', { color: woodColor }));
        this.mat('char', () => this.pbr('weathered_planks', { color: [0.5, 0.42, 0.38], roughness: 1 }));
        this.mat('iron', () => this.flat(0x2a282c, { roughness: 0.5, metalness: 0.85 }));
        this.mat('dark', () => this.flat(0x050505, { roughness: 1 }), { cast: false });
        this.mat('ember', () => {
            const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(this.env.fire.color).multiplyScalar(2.2), vertexColors: true, fog: false });
            this.disposables.push(m);
            return m;
        }, { cast: false, receive: false });
    }

    // -----------------------------------------------------------------------
    // 1. Ashes of Ziklag
    // -----------------------------------------------------------------------
    build_ashes() {
        const seed = this.seed;
        this.heightFn = (x, z) => {
            const lb = this.laneBlend(z);
            let h = (fbm(x * 0.07, z * 0.07, seed, 3) - 0.5) * 0.7 * lb;
            h += smooth(-50, -120, z) * (4 + ridged(x * 0.013, z * 0.02, seed + 5, 4) * 13);
            h += smooth(8, 14, z) * 0.4;
            return h;
        };
        this.buildTerrain(this.x0, this.x1, (x, y, z) => {
            const ash = fbm(x * 0.45, z * 0.89, seed + 3, 3);
            const verge = smooth(2.5, 5.1, Math.abs(z));
            return (0.63 + 0.77 * ash) * (1 - 0.41 * verge);
        });
        this.stdMaterials('large_sandstone_blocks', [2.3, 1.91, 1.56]);
        const burned = this.sootTint(0.9);
        const soot = (x, y, z) => burned(x, y, z) * (0.38 + 0.62 * smooth(-0.2, 1.6, y));
        const rng = this.rng;
        const ash = 0x8a8078;

        // The street front: house walls with doorways, colonnades and collapsed stretches,
        // separated by alleys so the low sun rakes across the lane.
        let x = this.minX - 30;
        while (x < this.maxX + 34) {
            const len = 5 + rng() * 6.5;
            const z = -6.6 - rng() * 2.0;
            const h = 3.4 + rng() * 2.6;
            const kind = rng();
            if (kind < 0.5) {
                this.ruinWall('stone', x + len / 2, z, len, h, (rng() - 0.5) * 0.1, { broken: 0.6 + rng() * 0.35, doors: rng() < 0.65 ? 1 : 0, windows: 2, tint: soot });
                if (rng() < 0.75) this.ruinWall('stone', x + 0.4, z - 2.9, 5.4, h * 0.9, Math.PI / 2, { broken: 0.8, tint: soot, windows: 1 });
                if (rng() < 0.6) this.ruinWall('stone', x + len - 0.4, z - 2.9, 5.4, h * 0.8, Math.PI / 2, { broken: 0.9, tint: soot });
                // Collapsed, charred roof beams leaning inside
                const beams = 1 + Math.floor(rng() * 3);
                for (let b = 0; b < beams; b++) {
                    this.block('char', x + 1 + rng() * (len - 2), z - 1.3 - rng() * 1.5, 0.2, 0.2, 3 + rng() * 2.4, rng() * 0.8 - 0.4, { pitch: 0.35 + rng() * 0.5, lift: 0.8 + rng() * 0.7, tile: 1.4 });
                }
                if (rng() < 0.6) this.addFire(x + 1 + rng() * (len - 2), this.heightFn(x, z - 1.4) + 0.1, z - 1.6 - rng(), 0.8 + rng() * 0.6, { light: 0 });
                else this.addSmokeColumn(x + len / 2, 0.3, z - 2, 1.4 + rng(), 4);
            } else if (kind < 0.72) {
                const n = 3 + Math.floor(rng() * 2);
                for (let i = 0; i < n; i++) {
                    this.pillar('stone', x + 0.8 + i * (len - 1.6) / (n - 1), z + 0.4, 2.4 + rng() * 2.6, 0.38, { broken: rng() < 0.65, tint: soot });
                }
                this.block('stone', x + len * 0.5, z + 1.5, 0.75, 0.75, 2.8, 1.3 + rng() * 0.5, { roll: 1.57, tint: soot });
                this.ruinWall('stone', x + len / 2, z - 3.2, len, h + 1, 0, { broken: 0.85, tint: soot, windows: 2 });
            } else {
                // A stretch that has fallen in completely: low stubs and heaped stone
                this.ruinWall('stone', x + len / 2, z, len, 1.9, (rng() - 0.5) * 0.15, { broken: 0.5, tint: soot });
                this.rubble(x + len / 2, z + 0.4, 12, len * 0.5, ash, 1.4);
                for (let i = 0; i < 5; i++) {
                    this.block('stone', x + rng() * len, z - 0.8 - rng() * 2, 0.6 + rng() * 0.6, 0.4 + rng() * 0.2, 0.5 + rng() * 0.4, rng() * 3, { tint: soot, roll: (rng() - 0.5) * 0.5, pitch: (rng() - 0.5) * 0.4 });
                }
                if (rng() < 0.5) this.addFire(x + len * rng(), 0.1, z - 1.5, 0.7 + rng() * 0.4, { light: 0 });
            }
            this.rubble(x + len / 2, z + 1.1, 6, len * 0.5, ash);
            for (let i = 0; i < 3; i++) {
                const bx = x + rng() * len;
                const bz = z + 0.9 + rng() * 0.9;
                if (bz < -4.3) this.block('stone', bx, bz, 0.5 + rng() * 0.5, 0.34 + rng() * 0.2, 0.4 + rng() * 0.4, rng() * 3, { tint: soot, roll: rng() * 0.3 });
            }
            x += len + 2.4 + rng() * 5.5;
        }

        // The city behind: roofless shells and the odd tower, taller toward the back.
        for (const [zRow, count, hMin, hMax] of [[-17, 17, 4, 7], [-29, 16, 5, 9.5], [-43, 15, 6, 12]]) {
            for (let i = 0; i < count; i++) {
                const px = lerp(this.minX - 62, this.maxX + 66, (i + 0.15 + rng() * 0.7) / count);
                const pz = zRow - rng() * 4;
                const w = 5 + rng() * 5;
                const h = lerp(hMin, hMax, rng());
                if (rng() < 0.82) this.shell('stone', px, pz, w, 4.5 + rng() * 3, h, { broken: 0.6 + rng() * 0.3, tint: soot, thick: 0.85 });
                else this.tower('stone', px, pz, 3.4 + rng() * 1.4, h * 1.2, { tint: soot });
                if (rng() < 0.45) this.addSmokeColumn(px, this.heightFn(px, pz) + h * 0.4, pz, 2.6 + rng() * 2.6, 5, 1.2);
                if (rng() < 0.25) this.addFire(px, this.heightFn(px, pz) + 0.2, pz, 1.5 + rng(), { light: 0, smoke: false });
            }
        }
        // The far city wall
        let wx = this.minX - 70;
        while (wx < this.maxX + 74) {
            const run = 14 + rng() * 12;
            this.ruinWall('stone', wx + run / 2, -56 - rng() * 3, run, 9 + rng() * 3, 0, { broken: 0.5, thick: 1.6, tint: soot, loose: false });
            wx += run + (rng() < 0.3 ? 6 + rng() * 8 : 0);
        }

        // Stumps, fallen trunks and scorched stone
        this.scatter(40, this.minX - 50, this.maxX + 55, -9.5, -40, (px, pz, y) => {
            if (rng() < 0.55) this.addModel('tree_stump_01', px, y - 0.1, pz, rng() * 6.28, 1 + rng() * 0.7, { color: 0x5a4c44 });
            else this.addModel(rng() < 0.5 ? 'dead_tree_trunk' : 'dead_tree_trunk_02', px, y - 0.05, pz, rng() * 6.28, 1.2 + rng() * 0.5, { color: 0x4a4038 });
        });
        this.scatter(60, this.minX - 50, this.maxX + 55, -5, -50, (px, pz, y) => {
            const s = 0.6 + rng() * 1.4;
            this.addModel(rng() < 0.5 ? 'namaqualand_boulder_05' : 'namaqualand_boulder_02', px, y - 0.1 * s, pz, rng() * 6.28, s, { color: ash });
        });
        // Foreground rubble and burnt stubble
        this.scatter(46, this.minX - 20, this.maxX + 20, 4.8, 7.6, (px, pz, y) => {
            const s = 0.3 + rng() * 0.5;
            this.addModel(rng() < 0.6 ? 'namaqualand_boulders_01' : 'namaqualand_rocks_01', px, y - 0.03, pz, rng() * 6.28, s, { color: ash, shadow: false });
        });
        this.grassField(2200, () => {
            const px = lerp(this.minX - 30, this.maxX + 30, rng());
            const pz = rng() < 0.3 ? lerp(4.7, 8, rng()) : lerp(-4.5, -22, rng() * rng());
            return fbm(px * 0.15, pz * 0.15, seed + 77, 2) > 0.46 ? [px, pz] : null;
        }, { height: 0.3, colorA: 0x3a3024, colorB: 0x6a5a3c, amp: 0.04, blades: 9 });
        // Smouldering ground
        for (let i = 0; i < 16; i++) {
            const px = lerp(this.minX - 10, this.maxX + 10, rng());
            this.addSmokeColumn(px, 0.1, lerp(-4.8, -12, rng()), 0.7 + rng() * 0.6, 2, 0.8);
        }
        this.ashesStreet();
    }

    /** The street runs from the market, past the well, to the burnt town gate. */
    ashesStreet() {
        const rng = this.rng;
        this.mat('basalt', () => this.pbr('medieval_blocks_02', { color: [1.35, 1.21, 1.12], normalScale: 0.85 }));
        this.mat('burntBark', () => this.pbr('bark_brown_02', { color: [0.68, 0.55, 0.48], normalScale: 1.4 }));
        this.mat('canvas', () => this.flat(0xffffff, { side: THREE.DoubleSide, roughness: 1 }));

        for (const [x, z, height] of [[-2.1, -6.1, 5.3], [14, -7, 4.6], [36, -6, 5.8], [62, -7, 4.9], [90, -6.5, 6.3], [114, -6.8, 5]]) {
            this.burntTree(x, z, height);
        }
        this.marketStall(5.8, -5.15, 5.7, 0x953e29);
        this.marketStall(19, -5.6, 4.5, 0x386477);
        this.marketStall(44.3, -5.15, 3.1, 0x966937, 1.05);
        this.marketStall(84, -5.3, 5, 0x7c3030, 0.67);
        this.wreckedCart(28.2, -5.9);
        this.wreckedCart(67.6, -5.8);
        this.addModel('wooden_crate_02', 71.7, 0, -5.3, 0.3, 1.45);
        this.addModel('wine_barrel_01', 72.9, 0, -5.4, 1.3, 1.15);
        this.addModel('wicker_basket_01', 72.3, 0, -4.5, 0.4, 1.8);
        this.ashesWell(55.7, -5.35);
        this.ashesGate(this.stageDef.waves.at(-1).lockX, -6.2);

        // Keep the high debris behind the wagons. Only low fragments line the camera side.
        for (let x = this.minX - 12; x < this.maxX + 12; x += 1.1 + rng() * 2.2) {
            const z = rng() < 0.52 ? -4.5 : 4.4;
            const courses = Math.floor(rng() * 5);
            for (let i = 0; i < courses; i++) {
                this.block('basalt', x + i * 0.57, z + 0.25 * rng(), 0.55, 0.12 + 0.06 * rng(), 0.41,
                    (rng() - 0.5) * 0.25, { lift: -0.07, tile: 2.3, roll: (rng() - 0.5) * 0.14 });
            }
            for (let i = 0; i < 16; i++) {
                const px = x + (rng() - 0.5) * 2.7;
                const pz = z + (rng() - 0.5) * 1.85;
                const r = 0.035 + rng() ** 3 * 0.22;
                const shard = new THREE.IcosahedronGeometry(r);
                const matrix = trs(px, 0.01, pz, rng() * Math.PI, 1.35, 0.46, 0.85, rng() * 0.45);
                this.addStatic(i % 4 ? 'basalt' : 'stone', prep(shard, matrix, 2.3), px);
            }
            if (rng() < 0.7) this.block('char', x, z, 0.6 + rng() * 1.5, 0.09, 0.16, rng() * 0.9 - 0.45, { tile: 1.5 });
        }
        for (const [x, z, scale] of [
            [-6, -5.4, 0.65], [0.6, -6.3, 1.2], [8.9, -5.4, 0.75], [16.8, -5.2, 0.55],
            [27.5, -5.5, 1.35], [38, -5, 0.75], [49.1, -6.3, 1.6], [58.8, -5.8, 0.7],
            [66.3, -5.5, 1.1], [78, -5.6, 1.25], [86.4, -5, 0.7], [95, -5.5, 1.25],
            [100.7, -4.9, 1.35], [107.3, -5, 1.5], [115, -5.5, 0.8],
        ]) {
            this.burningTimber(x, z, scale);
        }
        // Fallen roof frames slope from the surviving walls into the fires.
        for (const [x, z, side] of [[0.6, -6.3, 1], [38, -5, 1], [49.1, -6.3, -1], [78, -5.6, 1], [95, -5.5, 1]]) {
            for (let i = 0; i < 3; i++) {
                const rise = 1.6 + rng() * 1.6;
                this.block('char', x + side * 1.29, z - 0.55 - i * 0.49, Math.hypot(2.8, rise), 0.20, 0.22, 0,
                    { roll: side * Math.atan2(rise, 2.8), lift: rise * 0.5, tile: 1.6 });
            }
            this.block('char', x + side * 2.6, z - 1, 0.24, 3.4, 0.23, 0, { lift: 0.25 });
            this.addSmokeColumn(x + side * 0.5, 0.1, z - 1, 1.05, 9, 1.6);
        }
        for (let x = this.minX - 12; x < this.maxX + 12; x += 3 + rng() * 5) {
            this.mists.push(x, 0, -6 - rng() * 9, rng(), 1.5 + rng() * 2.5, 0.06, 2.1);
        }
    }

    marketStall(x, z, width, dye, collapse = 0) {
        const rng = this.rng;
        const height = 2.25 + rng() * 0.42;
        const depth = 1.65;
        for (const side of [-1, 1]) {
            const px = x + side * (width / 2 - 0.1);
            const drop = side > 0 ? collapse : 0;
            for (const back of [0, 1]) {
                const h = height + back * 0.85 - drop;
                this.block('wood', px, z - back * depth, 0.13, h + 0.3, 0.13, 0, { lift: h * 0.08, tile: 1.6 });
            }
            this.block('char', px, z - depth / 2, 0.12, 0.12, depth + 0.28, 0, { pitch: 0.47, lift: height + 0.39 - drop });
        }
        this.block('wood', x, z, Math.hypot(width, collapse) + 0.36, 0.12, 0.14, 0,
            { lift: height - 0.06 - collapse / 2, roll: -Math.atan2(collapse, width) });
        // Striped linen sags between poles. The front edge hangs in uneven, charred strips.
        const cloth = new THREE.PlaneGeometry(1, 1, 72, 14);
        const p = cloth.attributes.position;
        const uv = cloth.attributes.uv;
        const stripe = new THREE.Color(dye);
        const linen = new THREE.Color(0xceb68c);
        const tears = Array.from({ length: 73 }, () => rng() ** 4 * 0.34);
        for (let i = 0; i < p.count; i++) {
            const u = uv.getX(i);
            const v = uv.getY(i);
            const t = Math.max(0, (v * 14 - 3) / 11);
            const fold = Math.sin(u * 47) * 0.055 + Math.cos(u * 26) * 0.03;
            const drop = Math.max(0, 1 - v * 14 / 3) * (0.5 - tears[Math.round(u * 72)]);
            const sag = 0.17 * Math.sin(Math.PI * u) + 0.15 * Math.sin(Math.PI * t);
            p.setXYZ(i, (u - 0.5) * width, t * 0.85 + fold - sag - drop - collapse * u, 0.1 - t * (depth + 0.1) + fold - 0.18 * drop);
        }
        cloth.computeVertexNormals();
        const fabric = prep(cloth, trs(x, height + 0.08, z));
        const color = fabric.attributes.color;
        const coords = fabric.attributes.uv;
        for (let i = 0; i < color.count; i++) {
            const u = coords.getX(i);
            const v = coords.getY(i);
            const c = Math.round(u * 72) % 12 < 3 ? linen : stripe;
            const fade = (0.3 + 0.7 * smooth(0, 0.27, v)) * (0.64 + 0.36 * Math.sin(u * Math.PI));
            color.setXYZ(i, c.r * fade, c.g * fade, c.b * fade);
        }
        this.addStatic('canvas', fabric, x);
        this.block('wood', x, z - 0.4, width * 0.74, 0.11, 0.83, 0, { lift: 0.82 });
        for (const side of [-1, 1]) {
            this.block('char', x + side * width * 0.29, z - 0.4, 0.15, 0.95, 0.65);
            if (!collapse || side < 0) this.addModel('ceramic_vase_03', x + side * width * 0.22, 0.92, z - 0.4, rng() * 6, 1.2 + rng(), { color: 0xb16c4e });
        }
        this.addModel('wicker_basket_01', x - 0.24, 0.92, z - 0.35, 0.3, 1.4);
        this.addModel('wooden_crate_02', x - width * 0.36, 0, z + 0.54, -0.18, 1.18);
        this.addModel('wine_barrel_01', x + width * 0.38, 0, z + 0.34, 0.3, 0.96);
    }

    ashesWell(x, z) {
        for (let course = 0; course < 3; course++) {
            for (let i = 0; i < 14; i++) {
                const a = (i + 0.5 * (course % 2)) * Math.PI / 7;
                this.block(course === 2 ? 'stone' : 'basalt', x + Math.sin(a), z + Math.cos(a),
                    0.46, 0.32, course === 2 ? 0.44 : 0.33, a, { lift: 0.31 * course });
            }
        }
        for (const side of [-1, 1]) this.block('wood', x + side * 1.12, z, 0.18, 3.15, 0.2, 0, { lift: 0.18 });
        this.block('wood', x, z, 2.92, 0.23, 0.26, 0, { lift: 2.82 });
        this.block('char', x, z, 2.75, 0.15, 0.14, 0, { lift: 1.95 });
        for (let i = -4; i <= 4; i++) {
            const loop = new THREE.TorusGeometry(0.12, 0.024, 5, 14);
            this.addStatic('wood', prep(loop, trs(x + i * 0.05, 2.01, z, Math.PI / 2), 0.8), x);
        }
        this.limb('wood', [V3(x, 2, z + 0.12), V3(x, 1, z + 0.12), V3(x, 0, z + 0.12)], 0.025, 0.025);
        this.addModel('ceramic_vase_03', x + 1.65, 0, z + 0.33, 0.8, 2.1, { color: 0xb6734c });
    }

    wreckedCart(x, z) {
        // One axle remains. The bed rests on its broken end and the loose wheel leans against it.
        for (let i = -2; i <= 2; i++) {
            this.block('wood', x, z + i * 0.32, 3.4, 0.12, 0.3, 0, { roll: 0.24, lift: 0.45, tile: 1.7 });
        }
        for (const side of [-1, 1]) {
            this.block('char', x, z + side * 0.75, 3.5, 0.33, 0.1, 0, { roll: 0.24, lift: 0.58 });
            this.block('wood', x + 2.5, z + side * 0.54, 2.2, 0.1, 0.1, 0, { roll: -0.33, lift: 0.42 });
        }
        this.block('iron', x + 0.91, z, 0.13, 0.13, 2.1, 0, { lift: 0.62 });
        for (const [dx, dz, tilt] of [[0.91, -0.92, 0], [0.91, 0.92, 0], [-1.2, 1.12, 0.79]]) {
            const at = trs(x + dx, 0.65 * Math.cos(tilt), z + dz, 0, 1, 1, 1, -tilt);
            const rim = new THREE.TorusGeometry(0.59, 0.073, 7, 28);
            this.addStatic('wood', prep(rim, at, 1.8), x);
            const tyre = new THREE.CylinderGeometry(0.66, 0.66, 0.095, 28, 1, true).rotateX(Math.PI / 2);
            this.addStatic('iron', prep(tyre, at), x);
            for (let i = 0; i < 5; i++) {
                const spoke = new THREE.BoxGeometry(0.063, 1.16, 0.075).rotateZ(i * Math.PI / 5);
                this.addStatic('wood', prep(spoke, at, 1.4), x);
            }
            const hub = new THREE.CylinderGeometry(0.12, 0.14, 0.28, 10).rotateX(Math.PI / 2);
            this.addStatic('iron', prep(hub, at), x);
        }
    }

    ashesGate(x, z) {
        const soot = this.sootTint(0.85);
        const flags = this.makeBannerMaterial('#751c12', '#d49043');
        for (const side of [-1, 1]) {
            const px = x + side * 4.4;
            this.tower('basalt', px, z - 1.3, 3.3, side > 0 ? 6.9 : 5.7, { tint: soot });
            this.banner(px - 0.42, z + 0.64, 4.75, flags);
            this.block('stone', x + side * 2.69, z, 0.65, 4.52, 1.45, 0, { lift: 0.34, tint: soot });
            this.block('stone', x + side * 2.69, z, 0.91, 0.31, 1.67, 0, { lift: 4.2 });
        }
        for (let i = 0; i < 15; i++) {
            const a = (i + 0.5) * Math.PI / 15;
            this.block('stone', x + Math.cos(a) * 2.65, z, 0.58, 0.68, 1.45, 0,
                { lift: 4.04 + Math.sin(a) * 2.65, roll: a - Math.PI / 2, tint: soot });
        }
        for (let i = 0; i < 13; i++) {
            const h = 3.9 + this.rng() * 0.95 - Math.sin(i / 12 * Math.PI) * 2.7;
            this.block('char', x + (i - 6) * 0.36, z - 0.35, 0.35, h, 0.18, 0, { lift: h * 0.08, tile: 1.8 });
        }
        this.block('iron', x, z - 0.22, 4.8, 0.16, 0.11, 0, { lift: 0.66 });
        this.burningTimber(x, z - 1.3, 1.9);
    }

    burningTimber(x, z, scale) {
        const y = this.heightFn(x, z);
        const rng = this.rng;
        for (let i = 0; i < 6; i++) {
            this.block('char', x + (rng() - 0.5) * scale, z + rng() * 0.42, (1.2 + rng()) * scale, 0.16, 0.17, rng() - 0.5,
                { roll: (rng() - 0.5) * 0.54, tile: 1.4, lift: i * 0.065 });
        }
        for (let i = 0; i < 24; i++) {
            const coal = new THREE.IcosahedronGeometry(0.025 + rng() * 0.065);
            const at = trs(x + (rng() - 0.5) * scale * 2.1, y + 0.03, z + rng() * 0.88, rng() * Math.PI, 1.3, 0.47, 1);
            this.addStatic('ember', prep(coal, at, 0, () => 0.2 + rng() * 0.8), x);
        }
        // The existing particle system carries smoke, sparks and the surrounding glow.
        this.addFire(x, y + 0.2, z, scale * 0.78, { light: 30 * scale, drift: 1.1 });
        this.addSmokeColumn(x, y + 0.35, z, 1.5 * scale, 8, 1.3);
        const tongues = scale < 0.8 ? [0, 0.42] : [-0.49, -0.18, 0.1, 0.49];
        for (const side of tongues) {
            const flame = makeFlame({
                width: (0.78 + rng() * 0.56) * scale, height: (1.2 + rng() * 1.55) * scale,
                intensity: 2.1, speed: 0.8 + rng() * 0.6, axis: V3(0.08 + rng() * 0.27, 1, 0),
            });
            flame.material.uniforms.uSeed.value = rng() * 40;
            flame.position.set(x + side * scale, y + 0.08, z + 0.43);
            flame.frustumCulled = true;
            this.group.add(flame);
            this.disposables.push(flame.material);
        }
    }

    burntTree(x, z, height) {
        const rng = this.rng;
        const base = this.heightFn(x, z);
        const lean = (rng() - 0.5) * 1.25;
        const point = (dx, h, dz) => V3(x + lean * h + dx, base + height * h, z + dz);
        const stem = [point(0, -0.04, 0), point(0.12, 0.22, 0), point(-0.1, 0.56, 0), point(0.28, 0.78, 0.16), point(0.1, 1, 0.08)];
        this.limb('burntBark', stem, 0.39, 0.045, { radial: 10 });
        for (let i = 0; i < 7; i++) {
            const start = stem[1 + i % 3];
            const side = i % 2 ? -1 : 1;
            const length = (1.1 + rng() * 1.55) * side;
            const elbow = start.clone().add(V3(length * 0.42, 0.45 + rng(), rng() - 0.5));
            const fork = elbow.clone().add(V3(length * 0.4, rng() * 0.55, rng() - 0.5));
            const tip = fork.clone().add(V3(length * 0.22, 0.25 + rng(), 0.14));
            this.limb('burntBark', [start, elbow, fork, tip], 0.13, 0.018);
            for (const joint of [elbow, fork]) {
                const bend = joint.clone().add(V3(0.18 * side, 0.45, -0.24));
                this.limb('burntBark', [joint, bend, bend.clone().add(V3(-0.35 + rng(), 0.46 + rng() * 0.47, -0.2))], 0.047, 0.007);
            }
        }
        this.rubble(x, z, 6, 1.25, 0x766455, 0.87);
    }

    // -----------------------------------------------------------------------
    // 2. The Negev Road
    // -----------------------------------------------------------------------
    build_negev() {
        const seed = this.seed;
        this.heightFn = (x, z) => {
            const lb = this.laneBlend(z);
            let h = (fbm(x * 0.045, z * 0.055, seed, 3) - 0.5) * 1.7 * lb;
            const mesa = smooth(0.5, 0.57, fbm(x * 0.0105 + 3.1, z * 0.017 + 9.2, seed + 4, 3)) * smooth(-40, -58, z);
            h += mesa * (11 + 7 * fbm(x * 0.03, z * 0.03, seed + 8, 2));
            h += smooth(-48, -150, z) * 3.5;
            h -= smooth(7, 13, z) * 0.3;
            return h;
        };
        this.buildTerrain(this.x0, this.x1, (x, y, z, steep) => {
            const band = 0.9 + 0.2 * Math.sin(y * 1.3 + fbm(x * 0.05, z * 0.05, seed, 2) * 3);
            return steep > 0.3 ? [0.95 * band, 0.78 * band, 0.62 * band] : 1;
        });
        this.stdMaterials('large_sandstone_blocks', 0xd0c0a8);
        const rng = this.rng;
        const rock = [0xffffff, 0xf0e4d4, 0xe6d6c2];

        // Boulder clusters behind the road
        for (let i = 0; i < 26; i++) {
            const cx = lerp(this.minX - 40, this.maxX + 44, (i + rng()) / 26);
            const cz = -6.5 - rng() * rng() * 26;
            const big = 1.2 + rng() * 2.4;
            const id = ['namaqualand_boulder_03', 'namaqualand_boulder_02', 'namaqualand_boulder_05'][Math.floor(rng() * 3)];
            this.addModel(id, cx, this.heightFn(cx, cz) - 0.2 * big, cz, rng() * 6.28, big, { color: rock[i % 3] });
            const n = 2 + Math.floor(rng() * 3);
            for (let k = 0; k < n; k++) {
                const px = cx + (rng() - 0.5) * 5;
                const pz = Math.min(-5.2, cz + (rng() - 0.5) * 3.5);
                const s = 0.4 + rng() * 0.9;
                this.addModel(rng() < 0.5 ? 'namaqualand_boulder_05' : 'namaqualand_boulder_02', px, this.heightFn(px, pz) - 0.08 * s, pz, rng() * 6.28, s, { color: rock[k % 3] });
            }
        }
        // Far boulders at the foot of the mesas
        this.scatter(34, this.minX - 70, this.maxX + 72, -36, -70, (px, pz, y) => {
            const s = 2.5 + rng() * 4;
            this.addModel(rng() < 0.5 ? 'namaqualand_boulder_03' : 'namaqualand_boulder_02', px, y - 0.3 * s, pz, rng() * 6.28, s);
        });
        // Quiver trees
        for (let i = 0; i < 22; i++) {
            const px = lerp(this.minX - 36, this.maxX + 40, (i + rng() * 0.9) / 22);
            const pz = -6.5 - rng() * 30;
            const tall = rng() < 0.6;
            this.addModel(tall ? 'quiver_tree_01' : 'quiver_tree_02', px, this.heightFn(px, pz) - 0.05, pz, rng() * 6.28, tall ? 1.9 + rng() * 1.3 : 2.4 + rng() * 1.4);
        }
        // Dry scrub
        this.scatter(46, this.minX - 36, this.maxX + 40, -4.8, -40, (px, pz, y) => {
            const k = rng();
            if (k < 0.5) this.addModel('wild_rooibos_bush', px, y - 0.03, pz, rng() * 6.28, 0.9 + rng() * 0.9, { color: 0xd8c8a0 });
            else this.addModel('shrub_04', px, y, pz, rng() * 6.28, 2.2 + rng() * 2, { color: 0xc8b890, shadow: false });
        });
        this.scatter(60, this.minX - 30, this.maxX + 34, -4.6, -26, (px, pz, y) => {
            this.addModel(rng() < 0.5 ? 'namaqualand_rocks_01' : 'namaqualand_boulders_01', px, y - 0.02, pz, rng() * 6.28, 0.7 + rng() * 1.2, { shadow: false });
        });
        this.scatter(10, this.minX - 20, this.maxX + 20, -8, -28, (px, pz, y) => {
            this.addModel('dead_tree_trunk_02', px, y - 0.1, pz, rng() * 6.28, 1.1 + rng() * 0.5);
        });
        // Foreground
        this.scatter(40, this.minX - 20, this.maxX + 20, 4.8, 7.6, (px, pz, y) => {
            const k = rng();
            if (k < 0.6) this.addModel('namaqualand_boulders_01', px, y - 0.03, pz, rng() * 6.28, 0.5 + rng() * 0.6, { shadow: false });
            else this.addModel('wild_rooibos_bush', px, y - 0.05, pz, rng() * 6.28, 0.6 + rng() * 0.4, { color: 0xd8c8a0, shadow: false });
        });
        this.grassField(2400, () => {
            const px = lerp(this.minX - 34, this.maxX + 36, rng());
            const pz = rng() < 0.25 ? lerp(4.6, 8.4, rng()) : lerp(-4.4, -34, rng() * rng());
            return fbm(px * 0.12, pz * 0.12, seed + 21, 2) > 0.44 ? [px, pz] : null;
        }, { height: 0.42, colorA: 0xa89860, colorB: 0xd8c88a, amp: 0.07, blades: 6, tip: 1.35 });
        // A waymarker cairn and a broken cart-like pile add a human trace to the road.
        for (const mx of [18, 52, 84, 108]) {
            this.block('stone', mx, -5.3, 0.7, 0.5, 0.6, 0.3);
            this.block('stone', mx + 0.1, -5.3, 0.5, 0.4, 0.45, 0.9, { lift: 0.45 });
            this.block('stone', mx, -5.25, 0.32, 0.3, 0.3, 0.2, { lift: 0.82 });
        }
    }

    // -----------------------------------------------------------------------
    // 3. Brook Besor
    // -----------------------------------------------------------------------
    build_besor() {
        const seed = this.seed;
        const riverZ = (x) => -15.5 + 2.4 * Math.sin(x * 0.043) + (fbm(x * 0.03, 0, seed + 2, 2) - 0.5) * 4;
        const waterY = -0.42;
        this.heightFn = (x, z) => {
            const lb = this.laneBlend(z);
            const d = Math.abs(z - riverZ(x));
            let h = (fbm(x * 0.06, z * 0.07, seed, 3) - 0.5) * 0.9 * lb;
            h -= 1.45 * (1 - smooth(3.6, 7.6, d)) * smooth(-4.5, -8.5, z);
            h += smooth(-25, -75, z) * (4 + 13 * fbm(x * 0.014, z * 0.02, seed + 6, 3));
            h += smooth(-85, -150, z) * ridged(x * 0.011, z * 0.01, seed + 12, 4) * 20;
            return h;
        };
        const g = this.env.ground;
        this.terrainMaterial.dispose();
        this.terrainMaterial = this.makeTerrainMaterial({ ...g, wetZ: -15.5, wetW: 10.5, wet: 0.85 });
        this.buildTerrain(this.x0, this.x1, (x, y, z, steep) => {
            const grassy = smooth(-22, -40, z);
            return [lerp(1, 0.82, grassy), lerp(1, 1.06, grassy), lerp(1, 0.72, grassy)];
        });
        this.stdMaterials('medieval_blocks_02', 0xa8a498);
        const rng = this.rng;

        // Water surface: a strip that follows the channel, alpha fading at the shore.
        {
            const xs = [];
            for (let x = this.x0; x <= this.x1; x += 2.2) xs.push(x);
            const across = 14;
            const halfW = 9.5;
            const pos = [];
            const uv = [];
            const col = [];
            for (const x of xs) {
                const zc = riverZ(x);
                for (let j = 0; j <= across; j++) {
                    const z = zc + lerp(-halfW, halfW, j / across);
                    const depth = waterY - this.heightFn(x, z);
                    pos.push(x, waterY, z);
                    uv.push(x * 0.25, z * 0.25);
                    const a = smooth(0.02, 0.5, depth);
                    const deep = smooth(0.1, 1.0, depth);
                    col.push(lerp(0.75, 0.32, deep), lerp(0.85, 0.5, deep), lerp(0.8, 0.52, deep), a * 0.9);
                }
            }
            const idx = [];
            for (let i = 0; i < xs.length - 1; i++) {
                for (let j = 0; j < across; j++) {
                    const a = i * (across + 1) + j;
                    const b = a + across + 1;
                    idx.push(a, a + 1, b, a + 1, b + 1, b);
                }
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
            geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
            geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
            geo.setIndex(idx);
            geo.computeVertexNormals();
            const water = new THREE.MeshStandardMaterial({
                color: 0x5c7a78, roughness: 0.06, metalness: 0.0, normalMap: this.waterNormalTex,
                transparent: true, vertexColors: true, envMapIntensity: 1.9, depthWrite: false,
            });
            water.normalScale.set(0.55, 0.55);
            const uWaterTime = this.waterUniforms.uWaterTime;
            water.onBeforeCompile = (shader) => {
                applyAtmosphereUniforms(shader);
                shader.uniforms.uWaterTime = uWaterTime;
                shader.fragmentShader = shader.fragmentShader
                    .replace('#include <normalmap_pars_fragment>', '#include <normalmap_pars_fragment>\nuniform float uWaterTime;')
                    .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace(
                        'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
                        `vec3 wn1 = texture2D( normalMap, vNormalMapUv * 0.55 + vec2( uWaterTime * 0.035, uWaterTime * 0.012 ) ).xyz * 2.0 - 1.0;
                         vec3 wn2 = texture2D( normalMap, vNormalMapUv * 1.3 + vec2( uWaterTime * 0.055, -uWaterTime * 0.03 ) ).xyz * 2.0 - 1.0;
                         vec3 mapN = normalize( vec3( wn1.xy + wn2.xy, wn1.z * wn2.z ) );`
                    ));
            };
            water.customProgramCacheKey = () => 'water';
            const mesh = new THREE.Mesh(geo, water);
            mesh.receiveShadow = true;
            mesh.matrixAutoUpdate = false;
            mesh.frustumCulled = false;
            mesh.renderOrder = 2;
            this.group.add(mesh);
            this.disposables.push(geo, water);
        }

        const nearBank = (x) => riverZ(x) + 7.2;
        // Reeds along both banks
        this.grassField(3200, () => {
            const px = lerp(this.minX - 40, this.maxX + 44, rng());
            const side = rng() < 0.62 ? 1 : -1;
            const pz = riverZ(px) + side * (6.0 + rng() * rng() * 3.2);
            if (pz > -4.5) return null;
            return fbm(px * 0.2, pz * 0.3, seed + 31, 2) > 0.36 ? [px, pz, 1 + rng() * 0.6] : null;
        }, { height: 1.25, width: 0.045, blades: 7, colorA: 0x5c7436, colorB: 0x9aa858, amp: 0.2, spread: 0.3, tip: 1.6 });
        // Meadow grass on the near ground and in front
        this.grassField(4200, () => {
            const px = lerp(this.minX - 36, this.maxX + 40, rng());
            const pz = rng() < 0.3 ? lerp(4.6, 8.6, rng()) : lerp(-4.4, nearBank(px) + 0.5, rng());
            if (pz > -4.4 && pz < 4.6) return null;
            return fbm(px * 0.16, pz * 0.2, seed + 41, 2) > 0.34 ? [px, pz] : null;
        }, { height: 0.48, colorA: 0x4e6a2c, colorB: 0x8aa04a, amp: 0.1, blades: 7, tip: 1.55 });
        // Far bank meadow
        this.grassField(2600, () => {
            const px = lerp(this.minX - 50, this.maxX + 54, rng());
            const pz = riverZ(px) - 7.5 - rng() * 16;
            return [px, pz, 1.3];
        }, { height: 0.6, colorA: 0x4a6628, colorB: 0x86a048, amp: 0.1, blades: 6, min: 0.2 });

        // Mossy rocks in and beside the water
        for (let i = 0; i < 20; i++) {
            const px = lerp(this.minX - 40, this.maxX + 44, (i + rng()) / 20);
            const pz = riverZ(px) + (rng() - 0.5) * 10;
            const s = 0.35 + rng() * 0.4;
            this.addModel('rock_moss_set_01', px, this.heightFn(px, pz) + 0.16 * s, pz, rng() * 6.28, s, { color: 0xc8d0b8 });
        }
        this.scatter(40, this.minX - 40, this.maxX + 44, -4.8, -8.5, (px, pz, y) => {
            const s = 0.5 + rng() * 0.9;
            this.addModel(rng() < 0.5 ? 'namaqualand_boulder_05' : 'namaqualand_boulder_02', px, y - 0.1 * s, pz, rng() * 6.28, s, { color: 0x8a9484 });
        });
        // Green shrubs
        for (let i = 0; i < 26; i++) {
            const px = lerp(this.minX - 46, this.maxX + 50, (i + rng()) / 26);
            const far = rng() < 0.6;
            const pz = far ? riverZ(px) - 8.5 - rng() * 14 : -5.2 - rng() * 2.2;
            this.addModel('shrub_02', px, this.heightFn(px, pz) - 0.05, pz, rng() * 6.28, far ? 1.3 + rng() * 1.2 : 0.7 + rng() * 0.4, { color: 0xc4e0a0 });
        }
        this.scatter(40, this.minX - 40, this.maxX + 44, -5, -9, (px, pz, y) => {
            this.addModel('grass_medium_01', px, y - 0.02, pz, rng() * 6.28, 1 + rng() * 0.8, { color: 0xb8d890, shadow: false });
        });
        this.scatter(26, this.minX - 20, this.maxX + 24, 4.8, 7.8, (px, pz, y) => {
            if (rng() < 0.5) this.addModel('grass_medium_01', px, y - 0.03, pz, rng() * 6.28, 0.9 + rng() * 0.5, { color: 0xb8d890, shadow: false });
            else this.addModel('namaqualand_boulders_01', px, y - 0.03, pz, rng() * 6.28, 0.5 + rng() * 0.5, { color: 0x8a9484, shadow: false });
        });
        // Trees on the far bank: scaled quiver trees read as bare riverside trees; driftwood on the shore.
        for (let i = 0; i < 16; i++) {
            const px = lerp(this.minX - 50, this.maxX + 54, (i + rng()) / 16);
            const pz = riverZ(px) - 9 - rng() * 22;
            this.addModel('quiver_tree_01', px, this.heightFn(px, pz) - 0.1, pz, rng() * 6.28, 2.6 + rng() * 2, { color: 0xb0d088 });
        }
        this.scatter(12, this.minX - 30, this.maxX + 34, -5.5, -8.5, (px, pz, y) => {
            this.addModel('dead_tree_trunk_02', px, y - 0.12, pz, rng() * 6.28, 1 + rng() * 0.6, { color: 0xa8a090 });
        });
        // An old ford marker
        this.pillar('stone', 46, -6.4, 1.7, 0.36, { broken: true });
        this.pillar('stone', 49.5, -6.6, 2.4, 0.36, { broken: true });
        // Low mist over the water
        this.smokeLight = 3.8;
        for (let i = 0; i < 26; i++) {
            const px = lerp(this.minX - 30, this.maxX + 34, (i + rng()) / 26);
            this.smokes.push(px, -0.6, riverZ(px) + (rng() - 0.5) * 6, rng(), 1.5 + rng(), 0.05 + rng() * 0.03, 2.2);
        }
    }

    // -----------------------------------------------------------------------
    // 4. The Night Pass
    // -----------------------------------------------------------------------
    build_nightpass() {
        const seed = this.seed;
        this.heightFn = (x, z) => {
            const lb = this.laneBlend(z);
            const notch = smooth(0.42, 0.62, fbm(x * 0.028 + 1.7, 0.5, seed + 3, 2));
            let h = (fbm(x * 0.08, z * 0.08, seed, 3) - 0.5) * 1.1 * lb;
            // Canyon wall rising straight behind the path, with gaps that show the sky.
            h += smooth(-6.8, -11.5, z) * (2.2 + 4.4 * notch + 1.6 * fbm(x * 0.11, z * 0.2, seed + 9, 2));
            h += smooth(-16, -42, z) * (3 + 9 * ridged(x * 0.02, z * 0.03, seed + 14, 3));
            h += smooth(-60, -140, z) * ridged(x * 0.012, z * 0.012, seed + 20, 4) * 16;
            h += smooth(6.5, 11, z) * (0.6 + fbm(x * 0.1, z * 0.1, seed + 30, 2));
            return h;
        };
        this.buildTerrain(this.x0, this.x1, (x, y, z, steep) => 0.8 + 0.3 * fbm(x * 0.1, z * 0.1 + y * 0.2, seed + 2, 2));
        this.stdMaterials('medieval_blocks_02', 0x8a8c94);
        const rng = this.rng;
        const cold = [0x8c94a4, 0x7c8494, 0x9aa0ac];

        // Cliff faces along the foot of the wall
        for (let i = 0; i < 34; i++) {
            const px = lerp(this.minX - 50, this.maxX + 54, (i + rng() * 0.8) / 34);
            const pz = -9.5 - rng() * 3.5;
            const s = 1.2 + rng() * 1.3;
            this.addModel('rock_face_01', px, this.heightFn(px, pz + 2) - 0.6, pz, (rng() - 0.5) * 0.7, [s, s * (0.9 + rng() * 0.7), s], { color: cold[i % 3] });
        }
        // Upper spires on the rim
        for (let i = 0; i < 22; i++) {
            const px = lerp(this.minX - 60, this.maxX + 64, (i + rng()) / 22);
            const pz = -18 - rng() * 16;
            const s = 1.6 + rng() * 2.2;
            this.addModel('rock_face_01', px, this.heightFn(px, pz) - 1, pz, rng() * 6.28, [s, s * 1.5, s], { color: cold[i % 3] });
        }
        this.scatter(60, this.minX - 40, this.maxX + 44, -4.8, -9.5, (px, pz, y) => {
            const s = 0.5 + rng() * 1.4;
            this.addModel(['namaqualand_boulder_05', 'namaqualand_boulder_02', 'namaqualand_boulder_03'][Math.floor(rng() * 3)], px, y - 0.12 * s, pz, rng() * 6.28, s, { color: cold[Math.floor(rng() * 3)] });
        });
        this.scatter(50, this.minX - 30, this.maxX + 34, -4.6, -8, (px, pz, y) => {
            this.addModel(rng() < 0.5 ? 'namaqualand_rocks_01' : 'namaqualand_boulders_01', px, y - 0.02, pz, rng() * 6.28, 0.7 + rng() * 1.1, { color: cold[0], shadow: false });
        });
        // Dead trees clinging to the rocks
        for (let i = 0; i < 18; i++) {
            const px = lerp(this.minX - 36, this.maxX + 40, (i + rng()) / 18);
            const pz = -5.6 - rng() * 3.4;
            this.addModel('dead_tree_trunk_02', px, this.heightFn(px, pz) - 0.4, pz, rng() * 6.28, 1.3 + rng() * 0.6, { pitch: -1.3 + rng() * 0.3, color: 0x7a7c84 });
        }
        this.scatter(14, this.minX - 30, this.maxX + 34, -5, -8, (px, pz, y) => {
            this.addModel('tree_stump_01', px, y - 0.1, pz, rng() * 6.28, 0.9 + rng() * 0.5, { color: 0x7a7c84 });
        });
        // Foreground ledge
        this.scatter(46, this.minX - 20, this.maxX + 24, 5.0, 8.5, (px, pz, y) => {
            const s = 0.4 + rng() * 0.6;
            this.addModel(rng() < 0.5 ? 'namaqualand_boulder_05' : 'namaqualand_boulders_01', px, y - 0.1 * s, pz, rng() * 6.28, s, { color: cold[1], shadow: false });
        });
        this.grassField(1300, () => {
            const px = lerp(this.minX - 30, this.maxX + 34, rng());
            const pz = rng() < 0.3 ? lerp(4.8, 8, rng()) : lerp(-4.4, -8, rng());
            return fbm(px * 0.2, pz * 0.2, seed + 51, 2) > 0.5 ? [px, pz] : null;
        }, { height: 0.36, colorA: 0x3a4438, colorB: 0x5c6650, amp: 0.13, blades: 5 });
        // Abandoned watch-fires: the raiders passed this way
        for (const fx of [12, 44, 71, 97]) this.bonfire(fx + rng() * 3, -5.6, 1.0, 44);
    }

    // -----------------------------------------------------------------------
    // The Thornwood (between Brook Besor and the Night Pass)
    // -----------------------------------------------------------------------
    build_thornwood() {
        const seed = this.seed;
        const rng = this.rng;
        const def = this.stageDef || {};
        const GLADE = def.glade ?? 59; // centre of the barrow glade, where the dead rise
        const bossX = ((def.waves || []).find((w) => w.boss) || { lockX: this.maxX - 12 }).lockX;
        this.heightFn = (x, z) => {
            const lb = this.laneBlend(z);
            let h = (fbm(x * 0.07, z * 0.08, seed, 3) - 0.5) * 1.0 * lb;
            h += smooth(-9, -36, z) * (0.6 + 3.4 * fbm(x * 0.018, z * 0.03, seed + 6, 3));
            h += smooth(-40, -130, z) * 7 * fbm(x * 0.012, z * 0.012, seed + 12, 3);
            h += smooth(6.2, 10, z) * (0.25 + 0.5 * fbm(x * 0.1, z * 0.1, seed + 30, 2));
            // The barrow: a long grassed-over mound behind the glade.
            const bx = x - GLADE;
            const bz = z + 13;
            h += 2.4 * Math.exp(-(bx * bx / 52 + bz * bz / 12));
            return h;
        };
        this.buildTerrain(this.x0, this.x1, (x, y, z) => {
            // Moss takes over away from the path.
            const moss = smooth(-5, -12, z) * 0.5 + smooth(5, 8, z) * 0.4;
            const n = 0.78 + 0.4 * fbm(x * 0.09, z * 0.11, seed + 2, 2);
            return [n * lerp(1, 0.78, moss), n * lerp(1, 1.08, moss), n * lerp(1, 0.66, moss)];
        });
        this.stdMaterials('medieval_blocks_02', 0x7c8478);
        this.mat('bark', () => this.pbr('bark_brown_02', { color: [0.82, 0.8, 0.74], normalScale: 1.3, envMapIntensity: 0.3 }));
        this.mat('barkFar', () => this.pbr('bark_brown_02', { color: [0.6, 0.62, 0.56], envMapIntensity: 0.2 }), { cast: false });
        this.mat('vine', () => this.flat(0x1c2616, { roughness: 1 }), { cast: false });
        this.mat('menhir', () => this.pbr('rock_boulder_dry', { color: [0.52, 0.58, 0.5], normalScale: 1.2 }));
        this.mat('rust', () => this.flat(0x74604e, { roughness: 0.55, metalness: 0.65 }));
        this.mat('graveGlow', () => {
            const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.08, 0.62, 0.42), vertexColors: true, fog: false });
            this.disposables.push(m);
            return m;
        }, { cast: false, receive: false });

        // Bark greens over with moss toward the foot of each tree.
        const barkTint = (bx, bz, dark = 1) => {
            const gy = this.heightFn(bx, bz);
            return (px, py, pz) => {
                const moss = smooth(4.5, 0.3, py - gy);
                const n = (0.7 + 0.5 * fbm(px * 0.8 + pz * 0.4, py * 0.3, seed + 3, 2)) * dark;
                return [n * (1 - 0.3 * moss), n * (1 + 0.12 * moss), n * (1 - 0.45 * moss)];
            };
        };
        const inGlade = (x, pad) => Math.abs(x - GLADE) < pad;

        // --- Trunks, in three depth layers -----------------------------------------
        // The great trees standing right behind the path.
        const heroTrunks = [];
        for (let x = this.minX - 44; x < this.maxX + 48; x += 5.2 + rng() * 4.4) {
            if (inGlade(x, 7.5) || Math.abs(x - (bossX + 5)) < 4) continue;
            const z = -5.8 - rng() * 2.8;
            const r = 0.5 + rng() * rng() * 0.75;
            this.trunk('bark', x, z, 20, r, { lean: (rng() - 0.5) * 0.05, leanYaw: rng() * 6.283, radial: 14, tint: barkTint(x, z) });
            heroTrunks.push({ x, z, r });
        }
        // One ancient tree marks the huntress's ground at the end of the path.
        this.trunk('bark', bossX + 5, -8.6, 22, 2.1, { radial: 18, flare: 1.15, tint: barkTint(bossX + 5, -8.6) });
        heroTrunks.push({ x: bossX + 5, z: -8.6, r: 2.1 });
        for (let i = 0; i < 78; i++) {
            const x = lerp(this.minX - 50, this.maxX + 54, (i + rng()) / 78);
            const z = -9.6 - rng() * 15;
            if ((inGlade(x, 8.5) && z > -17) || (Math.abs(x - (bossX + 5)) < 3.6 && z > -12)) continue;
            this.trunk('bark', x, z, 22, 0.36 + rng() * 0.6, { lean: (rng() - 0.5) * 0.07, leanYaw: rng() * 6.283, radial: 9, tint: barkTint(x, z, 0.85) });
        }
        const farTint = () => 0.7;
        for (let i = 0; i < 130; i++) {
            const x = lerp(this.minX - 70, this.maxX + 74, (i + rng()) / 130);
            const z = -25 - rng() * rng() * 60;
            this.trunk('barkFar', x, z, 26, 0.45 + rng() * 0.8, { lean: (rng() - 0.5) * 0.08, leanYaw: rng() * 6.283, radial: 6, tint: farTint, flare: 0.6 });
        }
        // Surface roots crawling out from the great trees.
        const rootTint = () => 0.62;
        for (const t of heroTrunks) {
            const count = 2 + Math.floor(rng() * 3);
            for (let k = 0; k < count; k++) {
                const yaw = rng() * 6.283;
                const len = 1.6 + rng() * 2.2 + t.r;
                const wig = (rng() - 0.5) * 1.2;
                const pts = [];
                for (let j = 0; j <= 5; j++) {
                    const u = j / 5;
                    const d = t.r * 0.8 + u * len;
                    const side = Math.sin(u * 3.1) * wig;
                    const px = t.x + Math.cos(yaw) * d - Math.sin(yaw) * side;
                    const pz = Math.min(t.z + Math.sin(yaw) * d + Math.cos(yaw) * side, -4.25);
                    pts.push(V3(px, this.heightFn(px, pz) + 0.28 * (1 - u) * (1 + t.r) - 0.16 * u - 0.02, pz));
                }
                this.limb('bark', pts, 0.1 + t.r * 0.14, 0.035, { tint: rootTint });
            }
        }

        // Lianas hanging out of the canopy, and a few slung between neighbouring trees.
        for (let i = 0; i < 46; i++) {
            const x = lerp(this.minX - 30, this.maxX + 34, (i + rng()) / 46);
            const z = -4.4 - rng() * 9;
            const bottom = 3.6 + rng() * 3.4;
            const sway = (rng() - 0.5) * 1.2;
            this.limb('vine', [V3(x, 15, z), V3(x + sway * 0.3, 10, z + 0.2), V3(x + sway, bottom + 2, z), V3(x + sway * 1.1, bottom, z + 0.1)], 0.05, 0.02, { radial: 4 });
        }
        for (let i = 0; i + 1 < heroTrunks.length; i += 2) {
            const a = heroTrunks[i];
            const b = heroTrunks[i + 1];
            if (Math.abs(b.x - a.x) > 11) continue;
            const ya = 7.5 + rng() * 2.5;
            const yb = 7.5 + rng() * 2.5;
            const sag = 1.6 + rng() * 1.6;
            this.limb('vine', [
                V3(a.x, ya, a.z), V3(lerp(a.x, b.x, 0.3), lerp(ya, yb, 0.3) - sag * 0.8, lerp(a.z, b.z, 0.3)),
                V3(lerp(a.x, b.x, 0.65), lerp(ya, yb, 0.65) - sag, lerp(a.z, b.z, 0.65)), V3(b.x, yb, b.z),
            ], 0.055, 0.045, { radial: 4 });
        }

        // --- Understory ----------------------------------------------------------------
        // Ferns: broad arching fronds crowding both edges of the path.
        this.grassField(2400, () => {
            const px = lerp(this.minX - 34, this.maxX + 38, rng());
            const pz = lerp(-4.5, -15, rng() * rng());
            return fbm(px * 0.18, pz * 0.22, seed + 41, 2) > 0.36 ? [px, pz, 0.8 + rng() * 0.7] : null;
        }, { height: 0.78, width: 0.06, blades: 13, colorA: 0x16301a, colorB: 0x2c5028, amp: 0.05, spread: 0.1, tip: 1.05, min: 0.3 });
        // The ones nearest the lens are kept low and nearly black, so they frame without glaring.
        this.grassField(700, () => {
            const px = lerp(this.minX - 24, this.maxX + 28, rng());
            const pz = lerp(5.0, 8.8, rng());
            return fbm(px * 0.18, pz * 0.22, seed + 43, 2) > 0.4 ? [px, pz, 0.7 + rng() * 0.5] : null;
        }, { height: 0.6, width: 0.05, blades: 13, colorA: 0x0c1a0e, colorB: 0x18301a, amp: 0.05, spread: 0.1, tip: 0.9, min: 0.3 });
        // Thin forest-floor grass between them.
        this.grassField(2200, () => {
            const px = lerp(this.minX - 34, this.maxX + 38, rng());
            const pz = rng() < 0.3 ? lerp(4.6, 8.4, rng()) : lerp(-4.4, -12, rng());
            return fbm(px * 0.2, pz * 0.2, seed + 51, 2) > 0.42 ? [px, pz] : null;
        }, { height: 0.34, colorA: 0x1a2c16, colorB: 0x304a24, amp: 0.08, blades: 6 });
        // Mossed rocks and boulders. There is so much growing in this wood that everything behind the road is drawn with the
        // lighter models: in its gloom they cannot be told from the full ones, which are twenty times the work.
        this.scatter(34, this.minX - 40, this.maxX + 44, -4.8, -13, (px, pz, y) => {
            const s = 0.28 + rng() * 0.3;
            this.addModel('rock_moss_set_01', px, y + 0.1 * s, pz, rng() * 6.283, s, { color: 0x8a9a7e, detail: false });
        });
        this.scatter(46, this.minX - 40, this.maxX + 44, -4.8, -11, (px, pz, y) => {
            const s = 0.45 + rng() * 0.9;
            this.addModel(rng() < 0.5 ? 'namaqualand_boulder_05' : 'namaqualand_boulder_02', px, y - 0.12 * s, pz, rng() * 6.283, s, { color: 0x5a6852 });
        });
        // Fallen trunks, dropped boughs and stumps.
        this.scatter(16, this.minX - 30, this.maxX + 34, -5.0, -10, (px, pz, y) => {
            if (inGlade(px, 7)) return;
            this.addModel('dead_tree_trunk_02', px, y - 0.14, pz, rng() * 6.283, 1.1 + rng() * 0.7, { color: 0x6c6c5a, detail: false });
        });
        this.scatter(26, this.minX - 30, this.maxX + 34, -4.6, -9, (px, pz, y) => {
            this.addModel('dead_tree_trunk', px, y + 0.02, pz, rng() * 6.283, 0.8 + rng() * 0.8, { color: 0x6a6656, shadow: false, detail: false });
        });
        this.scatter(14, this.minX - 30, this.maxX + 34, -5.0, -10, (px, pz, y) => {
            this.addModel('tree_stump_01', px, y - 0.08, pz, rng() * 6.283, 0.9 + rng() * 0.7, { color: 0x70705e, detail: false });
        });
        // Bramble tangles (the thorns the wood is named for) and dark shrubs.
        this.scatter(44, this.minX - 36, this.maxX + 40, -4.7, -12, (px, pz, y) => {
            this.addModel('wild_rooibos_bush', px, y - 0.04, pz, rng() * 6.283, 1.1 + rng() * 1.1, { color: 0x5a6040, detail: false });
        });
        this.scatter(30, this.minX - 36, this.maxX + 40, -5.4, -16, (px, pz, y) => {
            this.addModel('shrub_02', px, y - 0.05, pz, rng() * 6.283, 0.5 + rng() * 0.7, { color: 0x6e8c5c, detail: false });
        });
        // Foreground litter, soft in the lens.
        this.scatter(40, this.minX - 20, this.maxX + 24, 4.9, 8.6, (px, pz, y) => {
            const k = rng();
            if (k < 0.4) this.addModel('wild_rooibos_bush', px, y - 0.04, pz, rng() * 6.283, 0.9 + rng() * 0.7, { color: 0x3c4430, shadow: false });
            else if (k < 0.75) this.addModel('namaqualand_boulders_01', px, y - 0.03, pz, rng() * 6.283, 0.5 + rng() * 0.5, { color: 0x4a5644, shadow: false });
            else this.addModel('dead_tree_trunk', px, y + 0.02, pz, rng() * 6.283, 0.8 + rng() * 0.6, { color: 0x4e4c40, shadow: false });
        });

        // --- The barrow glade ------------------------------------------------------------
        // Standing stones in a broken ring before the mound, one fallen.
        const stones = [[-6.4, -5.5, 2.3, 0.1], [-4.6, -7.0, 2.9, -0.07], [-2.5, -8.1, 2.5, 0.05], [2.7, -8.2, 3.1, -0.09], [4.9, -6.9, 2.4, 0.12], [6.5, -5.4, 2.7, -0.05]];
        for (const [dx, z, h, roll] of stones) {
            this.block('menhir', GLADE + dx, z, 0.72 + rng() * 0.3, h, 0.46 + rng() * 0.2, rng() * 0.8 - 0.4, { roll, pitch: (rng() - 0.5) * 0.12, tile: 2.4 });
        }
        this.block('menhir', GLADE + 3.4, -5.4, 0.7, 2.5, 0.5, 0.5, { pitch: 1.45, tile: 2.4 });
        // The barrow door: two uprights and a lintel, with something faintly alight inside.
        const doorZ = -9.0;
        this.block('menhir', GLADE - 0.95, doorZ, 0.62, 2.5, 0.66, 0.05, { tile: 2.4 });
        this.block('menhir', GLADE + 0.95, doorZ, 0.62, 2.5, 0.66, -0.04, { tile: 2.4 });
        this.block('menhir', GLADE, doorZ, 2.9, 0.52, 0.8, 0.02, { lift: 2.1, tile: 2.4 });
        const doorY = this.heightFn(GLADE, doorZ);
        this.addStatic('dark', prep(new THREE.BoxGeometry(1.7, 2.4, 0.9), trs(GLADE, doorY + 1.0, doorZ - 0.75)), GLADE);
        this.addStatic('graveGlow', prep(new THREE.PlaneGeometry(1.1, 0.5), trs(GLADE, doorY + 0.22, doorZ - 0.2, 0, 1, 1, 1, -0.9), 0, (px, py) => smooth(doorY + 0.5, doorY, py) * 0.5), GLADE);
        this.fireSources.push({ x: GLADE, y: 1.2, z: -7.2, intensity: 34, phase: 0, w: 0, color: 0x6affc0 });
        // Cairns over the lesser graves.
        this.rubble(GLADE - 5.5, -6.2, 9, 1.3, 0x64705c, 0.8);
        this.rubble(GLADE + 6.0, -6.6, 9, 1.3, 0x64705c, 0.8);
        this.rubble(GLADE + 1.5, 6.4, 7, 1.4, 0x4c5646, 0.7);
        // Old blades driven into the earth as grave-markers.
        const graveSword = (x, z) => {
            const m = trs(x, this.heightFn(x, z), z, rng() * 6.283, 1, 1, 1, (rng() - 0.5) * 0.5, (rng() - 0.5) * 0.5);
            const part = (geo, ly) => this.addStatic('rust', prep(geo, m.clone().multiply(new THREE.Matrix4().makeTranslation(0, ly, 0))), x);
            part(new THREE.BoxGeometry(0.07, 0.9, 0.018), 0.2);
            part(new THREE.BoxGeometry(0.32, 0.05, 0.05), 0.66);
            part(new THREE.BoxGeometry(0.04, 0.2, 0.04), 0.78);
            part(new THREE.BoxGeometry(0.075, 0.075, 0.075), 0.9);
        };
        for (const [dx, z] of [[-7.2, -4.5], [-4.0, -4.7], [-1.2, -4.4], [1.6, -4.9], [4.2, -4.5], [7.0, -4.8], [-5.4, 4.8], [0.4, 5.1], [5.6, 4.9]]) graveSword(GLADE + dx, z);

        // --- What the Horde left behind: a few watch-braziers still burning ----------------
        for (const bx of [1.5, 28.5, 44.5, 73.5, 88.5]) this.brazier(bx, -5.1, { scale: 0.95, light: 44 });
        this.brazier(bossX - 2.5, -5.0, { scale: 1.05, light: 50 });
        this.brazier(bossX + 10.5, -5.2, { scale: 1.05, light: 50 });

        // --- Light: beams through the canopy, the leaf cover that shapes them, the fringe in view --
        const beams = [];
        for (let x = this.minX - 14; x < this.maxX + 20; x += 9 + rng() * 7) {
            if (inGlade(x, 9)) continue;
            beams.push({ x: x + rng() * 2, z: -8.5 + rng() * 8.5, w: 1.3 + rng() * 1.5 });
        }
        beams.push({ x: GLADE - 2.2, z: -6.4, w: 3.6 }, { x: GLADE + 4.5, z: -3.0, w: 1.8 }, { x: bossX + 4, z: -4.2, w: 3.0 });
        this.lightShafts(beams);

        // An overhead layer of leaves, out of frame, that exists to throw shade. It is laid out
        // on the ground it shadows and lifted along the sun's direction, with a hole over every beam.
        const kx = this.sunDir.x / this.sunDir.y;
        const kz = this.sunDir.z / this.sunDir.y;
        const cover = [];
        const nCover = Math.round((this.maxX - this.minX + 64) * 3.1);
        for (let i = 0; i < nCover; i++) {
            const gx = lerp(this.minX - 30, this.maxX + 34, rng());
            const gz = lerp(-24, 9.5, rng());
            const s = 5 + rng() * 3.5;
            if (beams.some((b) => Math.hypot(gx - b.x, gz - b.z) < b.w * 0.5 + s * 0.4)) continue;
            const hh = 15.5 + rng() * 2.5;
            cover.push({ x: gx + kx * hh, y: hh, z: gz + kz * hh, s, yaw: rng() * 6.283, pitch: (rng() - 0.5) * 0.3, roll: (rng() - 0.5) * 0.3 });
        }
        this.leafClumps(cover, { flat: true });

        // The canopy fringe that hangs into the top of the frame, layered in depth.
        const fringe = [];
        for (let pass = 0; pass < 4; pass++) {
            for (let x = this.minX - 40; x < this.maxX + 44; x += 2.2 + rng() * 1.8) {
                const k = rng();
                const z = k < 0.36 ? -3.6 - rng() * 4 : k < 0.72 ? -8 - rng() * 8 : -17 - rng() * 18;
                const dist = 13 - z;
                const top = 4.6 + dist * 0.125; // top edge of the frame at this depth
                const s = 4 + rng() * 3.4 + dist * 0.07;
                fringe.push({ x, y: top + s * (0.14 + rng() * 0.34), z, s, yaw: (rng() - 0.5) * 0.9, pitch: (rng() - 0.5) * 0.4, tone: (0.45 + rng() * 0.55) * (z < -16 ? 0.55 : 1) });
            }
        }
        // A few leaves right in front of the lens, along the top edge.
        for (let x = this.minX - 20; x < this.maxX + 24; x += 5.5 + rng() * 5) {
            const z = 4.6 + rng() * 3;
            const s = 2.4 + rng() * 1.4;
            fringe.push({ x, y: 4.6 + (13 - z) * 0.125 + s * (0.26 + rng() * 0.16), z, s, yaw: (rng() - 0.5) * 0.8, tone: 0.2 });
        }
        this.leafClumps(fringe, { cast: false });

        // --- Air: ground mist, fireflies, dust alight in the beams, grave-wisps at the barrow ----
        for (let i = 0; i < 46; i++) {
            const px = lerp(this.minX - 30, this.maxX + 34, (i + rng()) / 46);
            const pz = lerp(-12, 6, rng());
            this.mists.push(px, this.heightFn(px, pz) - 0.2, pz, rng(), 1.4 + rng() * 1.2, 0.03 + rng() * 0.02, 2 + rng() * 2);
        }
        for (let i = 0; i < 110; i++) {
            const px = lerp(this.minX - 24, this.maxX + 28, rng());
            const pz = lerp(-10, 7, rng());
            this.motes.push(px, this.heightFn(px, pz) + 0.5 + rng() * 2.3, pz, rng(), 0.7 + rng() * 0.8, 0.25 + rng() * 0.3, rng() * 0.6);
        }
        for (const b of beams) {
            for (let i = 0; i < 12; i++) {
                const k = 0.4 + rng() * 8;
                this.motes.push(b.x + this.sunDir.x * k + (rng() - 0.5) * b.w * 0.6, this.sunDir.y * k, b.z + this.sunDir.z * k, rng(), 0.3, 0.2 + rng() * 0.2, 0);
            }
        }
        for (let i = 0; i < 30; i++) {
            const px = GLADE + (rng() - 0.5) * 15;
            const pz = i < 22 ? lerp(-9.4, -4.6, rng()) : lerp(-3, 3, rng());
            this.wisps.push(px, this.heightFn(px, pz) + 0.3 + rng() * 1.6, pz, rng(), 0.5 + rng() * 0.5, 0.2 + rng() * 0.2, 0.9);
        }
    }

    // -----------------------------------------------------------------------
    // 6. The Hollow
    // -----------------------------------------------------------------------
    /**
     * One rounded boulder: a lumpy, smooth-shaded stone with its crown at (x, top, z).
     * `ax`, `b`, `az` are its half-sizes. `kv` sets how flat the crown is (2 is a ball, 5 a loaf)
     * and `kh` how square it is seen from above. With `trueTop` the lumps die away toward the
     * crown, so a boulder that is stood on is as high as the game says it is.
     */
    boulder(matKey, x, top, z, ax, b, az, { yaw = 0, roll = 0, kv = 4, kh = 2.8, lumps = 0.12, trueTop = true, tone = 1, detail = 5 } = {}) {
        const seed = this.seed + Math.floor(x * 53 + z * 29 + top * 11);
        const src = new THREE.IcosahedronGeometry(1, detail);
        const sp = src.attributes.position;
        const n = sp.count;
        const rot = new THREE.Matrix4().makeRotationFromEuler(_e.set(0, yaw, roll, 'YXZ'));
        const up = V3(0, 1, 0).applyMatrix4(rot);
        const cx = x - up.x * b;
        const cy = top - up.y * b;
        const cz = z - up.z * b;
        // The stone's surface along a unit direction, in its own frame.
        const surf = (d, out) => {
            const flat = Math.pow(Math.pow(Math.abs(d.x), kh) + Math.pow(Math.abs(d.z), kh), kv / kh);
            const g = Math.pow(flat + Math.pow(Math.abs(d.y), kv), -1 / kv);
            const w = trueTop ? 1 - 0.88 * smooth(0.55, 0.95, d.y) : 1;
            const lump = (fbm(d.x * 1.7 + d.y * 1.1 + 3.1, d.z * 1.7 - d.y * 0.8 + 1.7, seed, 3) - 0.5) * 1.6
                + (fbm(d.x * 4.3 - d.y * 2.0 + 9.2, d.z * 4.3 + d.y * 2.6 + 5.4, seed + 7, 2) - 0.5) * 0.5;
            const k = g * (1 + lumps * w * lump);
            return out.set(d.x * k * ax, d.y * k * b, d.z * k * az);
        };
        const pos = new Float32Array(n * 3);
        const nor = new Float32Array(n * 3);
        const col = new Float32Array(n * 3);
        const d = new THREE.Vector3();
        const t1 = new THREE.Vector3();
        const t2 = new THREE.Vector3();
        const p0 = new THREE.Vector3();
        const p1 = new THREE.Vector3();
        const p2 = new THREE.Vector3();
        const q = new THREE.Vector3();
        const AX = new THREE.Vector3(1, 0, 0);
        const AY = new THREE.Vector3(0, 1, 0);
        for (let i = 0; i < n; i++) {
            d.set(sp.getX(i), sp.getY(i), sp.getZ(i)).normalize();
            surf(d, p0);
            // The normal comes from the lumpy surface itself, so every vertex shared between
            // faces gets the same one and the stone shades as a single smooth mass.
            t1.crossVectors(d, Math.abs(d.y) > 0.9 ? AX : AY).normalize();
            t2.crossVectors(d, t1);
            surf(q.copy(d).addScaledVector(t1, 0.03).normalize(), p1).sub(p0);
            surf(q.copy(d).addScaledVector(t2, 0.03).normalize(), p2).sub(p0);
            q.crossVectors(p1, p2).normalize();
            if (q.dot(p0) < 0) q.negate();
            q.applyMatrix4(rot);
            p0.applyMatrix4(rot);
            const wx = p0.x + cx;
            const wy = p0.y + cy;
            const wz = p0.z + cz;
            pos[i * 3] = wx;
            pos[i * 3 + 1] = wy;
            pos[i * 3 + 2] = wz;
            nor[i * 3] = q.x;
            nor[i * 3 + 1] = q.y;
            nor[i * 3 + 2] = q.z;
            // Pale and lichened where it faces the sky, dark underneath and where it meets the ground.
            const sky = smooth(-0.5, 0.85, q.y);
            const grain = 0.82 + 0.36 * fbm(d.x * 2.6 + d.y * 1.4, d.z * 2.6 - d.y * 1.1, seed + 11, 2);
            const moss = smooth(0.5, 0.9, q.y) * smooth(0.4, 0.66, fbm(wx * 0.55, wz * 0.55, this.seed + 6, 2));
            const k = tone * grain * lerp(0.42, 1.0, sky) * lerp(0.7, 1, smooth(-0.3, 0.6, wy));
            col[i * 3] = k * lerp(1, 0.72, moss);
            col[i * 3 + 1] = k * lerp(1, 1.06, moss);
            col[i * 3 + 2] = k * lerp(1, 0.78, moss);
        }
        // Texture laid on per face from whichever side it mostly faces, so nothing smears.
        const uv = new Float32Array(n * 2);
        const ou = hash2(1, 2, seed) * 5;
        const ov = hash2(3, 4, seed) * 5;
        for (let i = 0; i < n; i += 3) {
            const fx = Math.abs(nor[i * 3] + nor[i * 3 + 3] + nor[i * 3 + 6]);
            const fy = Math.abs(nor[i * 3 + 1] + nor[i * 3 + 4] + nor[i * 3 + 7]);
            const fz = Math.abs(nor[i * 3 + 2] + nor[i * 3 + 5] + nor[i * 3 + 8]);
            for (let v = i; v < i + 3; v++) {
                const px = pos[v * 3];
                const py = pos[v * 3 + 1];
                const pz = pos[v * 3 + 2];
                uv[v * 2] = (fy >= fx && fy >= fz ? px : fx >= fz ? pz : px) / 2.4 + ou;
                uv[v * 2 + 1] = (fy >= fx && fy >= fz ? pz : py) / 2.4 + ov;
            }
        }
        src.dispose();
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        this.addStatic(matKey, geo, x);
    }

    /**
     * The rock the lane climbs over, as a heap of rounded boulders. Each level stretch of the
     * terrain is paved with boulders whose crowns are exactly the height the fighters stand on;
     * a slope is paved with boulders tipped to lie along it. They overlap, so the footing is
     * continuous, and a plain core sunk just under the crowns fills whatever gaps are left.
     * Behind the lane the heap climbs higher.
     */
    laneOutcrop(matKey, oc) {
        const T = this.terrain;
        const rng = this.rng;
        this.outcropCore(matKey, oc);
        const brk = T.breaks().filter((v) => v >= oc.x0 - 1e-6 && v <= oc.x1 + 1e-6);
        for (let i = 0; i + 1 < brk.length; i++) {
            const xa = brk[i];
            const xb = brk[i + 1];
            const w = xb - xa;
            if (w < 0.1) continue;
            const ha = T.surface(xa + 0.01);
            const hb = T.surface(xb - 0.01);
            const sloped = Math.abs(hb - ha) > 0.05;
            const slope = (hb - ha) / w;
            // Laid in courses from the lens back, each course split differently, like a dry-stone
            // heap and not a grid.
            let z1 = 5.9 - rng() * 0.7;
            while (z1 > -8.4) {
                const dz = 1.3 + rng() * 1.2;
                const z0 = z1 - dz;
                const cz = (z0 + z1) / 2;
                const walked = z1 > -4.1 && z0 < 4.4;
                const n = Math.max(1, Math.round(w / (sloped ? 1.4 : 1.45 + rng() * 0.9)));
                const cuts = [xa];
                for (let c = 1; c < n; c++) cuts.push(xa + (c + (rng() - 0.5) * 0.36) * (w / n));
                cuts.push(xb);
                for (let c = 0; c < n; c++) {
                    const cw = cuts[c + 1] - cuts[c];
                    const cx = (cuts[c] + cuts[c + 1]) / 2;
                    const h = sloped ? ha + slope * (cx - xa) : ha;
                    // Off the back of the lane the heap is free to be any height it likes.
                    let top = walked ? h : h + 0.15 + rng() * rng() * 1.5;
                    let bb = sloped ? 0.5 : clampN((top + 0.45) / 2, 0.42, 0.85);
                    this.boulder(matKey, cx, top, cz, cw * 0.66, bb, dz * 0.72, {
                        yaw: (rng() - 0.5) * (walked ? 0.3 : 1.4),
                        roll: sloped ? Math.atan(slope) : 0,
                        kv: walked ? 3.0 + 0.7 * bb : 2.4 + rng() * 0.8,
                        kh: 2.4 + rng() * 0.5,
                        lumps: walked ? 0.13 : 0.2,
                        trueTop: walked,
                        tone: 0.84 + rng() * 0.32,
                    });
                    // A stone too small to reach the ground rests on others: pile them up under it.
                    let wide = 1;
                    while (!sloped && top - 2 * bb > -0.2) {
                        top -= bb * 1.15;
                        bb = clampN((top + 0.45) / 2, 0.42, 0.85);
                        wide *= 1.12;
                        this.boulder(matKey, cx + (rng() - 0.5) * 0.4, top, cz + (rng() - 0.5) * 0.4, cw * 0.66 * wide, bb, dz * 0.72 * wide, {
                            yaw: (rng() - 0.5) * 1.2, kv: 2.5 + rng() * 0.7, kh: 2.4 + rng() * 0.5, lumps: 0.2, trueTop: false, tone: 0.7 + rng() * 0.25,
                        });
                    }
                }
                z1 = z0;
            }
        }
    }

    /** The plain rock under an outcrop's boulders: the same shape drawn in and sunk a little, to fill the gaps. */
    outcropCore(matKey, oc) {
        const T = this.terrain;
        const seed = this.seed + Math.floor(oc.x0 * 7);
        const shrunk = (x) => Math.min(T.surface(x - 0.4), T.surface(x), T.surface(x + 0.4)) - 0.3;
        const xs = [];
        for (let x = oc.x0 - 0.2; x <= oc.x1 + 0.2 + 1e-6; x += 0.2) xs.push(x);
        const zs = [];
        for (let z = 4.6; z >= -7.6; z -= 0.61) zs.push(z);
        const nc = xs.length;
        const nr = zs.length;
        const pos = new Float32Array(nc * nr * 3);
        for (let r = 0; r < nr; r++) {
            for (let c = 0; c < nc; c++) {
                const s = shrunk(xs[c]);
                const i = (r * nc + c) * 3;
                pos[i] = xs[c];
                pos[i + 1] = s <= 0.001 || r === 0 || r === nr - 1 ? -0.35 : s;
                pos[i + 2] = zs[r];
            }
        }
        const index = [];
        for (let r = 0; r < nr - 1; r++) {
            for (let c = 0; c < nc - 1; c++) {
                const a = r * nc + c;
                const b = a + 1;
                const d = a + nc;
                const e = d + 1;
                // Nothing to draw where all four corners are buried.
                if (pos[a * 3 + 1] < -0.3 && pos[b * 3 + 1] < -0.3 && pos[d * 3 + 1] < -0.3 && pos[e * 3 + 1] < -0.3) continue;
                index.push(a, b, d, b, e, d);
            }
        }
        if (!index.length) return;
        const indexed = new THREE.BufferGeometry();
        indexed.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        indexed.setIndex(index);
        const geo = indexed.toNonIndexed();
        indexed.dispose();
        geo.computeVertexNormals();
        projectUV(geo, 2.6);
        const p = geo.attributes.position;
        const col = new Float32Array(p.count * 3);
        for (let i = 0; i < p.count; i++) {
            // Kept dark: it is only ever glimpsed down a crack between two boulders.
            const k = 0.3 + 0.12 * hash2(Math.floor(p.getX(i) * 3), Math.floor(p.getZ(i) * 3), seed);
            col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        this.addStatic(matKey, geo, oc.x0);
    }

    /** A cluster of glowing caps growing out of a surface. `roll`/`pitch` tip it onto a wall. */
    fungus(x, y, z, r, { count = 3, roll = 0, pitch = 0, tone = 1 } = {}) {
        const rng = this.rng;
        const base = trs(x, y, z, pitch || roll ? 0 : rng() * 6.283, 1, 1, 1, pitch, roll);
        for (let i = 0; i < count; i++) {
            const cr = r * (i === 0 ? 1 : 0.4 + rng() * 0.45);
            const a = rng() * 6.283;
            const d = i === 0 ? 0 : r * (0.7 + rng() * 0.8);
            const stem = cr * (0.5 + rng() * 1.1);
            const local = new THREE.Matrix4().makeTranslation(Math.cos(a) * d, 0, Math.sin(a) * d);
            const t = tone * (0.55 + rng() * 0.6);
            const cap = new THREE.SphereGeometry(cr, 7, 3, 0, 6.283, 0, 1.45);
            cap.scale(1, 0.55, 1);
            cap.translate(0, stem, 0);
            // Brightest at the rim of the cap, dim at the crown, the way these things glow.
            this.addStatic('fungus', prep(cap, base.clone().multiply(local), 0, () => t), x);
            const st = new THREE.CylinderGeometry(cr * 0.16, cr * 0.22, stem + cr * 0.2, 5, 1, true);
            st.translate(0, stem * 0.5, 0);
            this.addStatic('fungus', prep(st, base.clone().multiply(local), 0, () => t * 0.35), x);
        }
    }

    /** One of the Lamplighter's lamps: an iron cage on a rope out of the dark overhead. */
    lantern(x, y, z, light = 26) {
        const rng = this.rng;
        const sway = (rng() - 0.5) * 0.5;
        this.limb('vine', [V3(x + sway, 15, z - 0.4), V3(x + sway * 0.5, 9, z - 0.2), V3(x, y + 0.5, z)], 0.022, 0.018, { radial: 4 });
        this.addStatic('iron', prep(new THREE.CylinderGeometry(0.05, 0.16, 0.14, 6), trs(x, y + 0.36, z)), x);
        this.addStatic('iron', prep(new THREE.CylinderGeometry(0.15, 0.11, 0.06, 6), trs(x, y - 0.02, z)), x);
        for (let i = 0; i < 4; i++) {
            const a = (i / 4) * 6.283 + 0.4;
            this.addStatic('iron', prep(new THREE.BoxGeometry(0.014, 0.34, 0.014), trs(x + Math.cos(a) * 0.14, y + 0.15, z + Math.sin(a) * 0.14)), x);
        }
        this.addStatic('ember', prep(new THREE.SphereGeometry(0.075, 7, 5), trs(x, y + 0.1, z)), x);
        this.addFire(x, y + 0.05, z, 0.26, { light, smoke: false, embers: false, drift: 0.1 });
    }

    build_hollow() {
        const seed = this.seed;
        const rng = this.rng;
        const T = this.terrain;
        const pits = T ? T.pits : [];
        const waves = (this.stageDef && this.stageDef.waves) || [];
        const locks = waves.map((w) => w.lockX);
        const bossX = (waves.find((w) => w.boss) || { lockX: this.maxX - 8 }).lockX;
        // Each ravine runs from in front of the lens back to a head a little way behind the path.
        const headZ = (pit) => -10.2 - 2.6 * hash2(Math.floor(pit.x0 * 3), 5, seed);
        this.heightFn = (x, z) => {
            const lb = this.laneBlend(z);
            let h = (fbm(x * 0.07, z * 0.08, seed, 3) - 0.5) * 1.1 * lb;
            h += smooth(-9, -36, z) * (0.8 + 3.8 * fbm(x * 0.018, z * 0.03, seed + 6, 3));
            h += smooth(-40, -130, z) * 8 * fbm(x * 0.012, z * 0.012, seed + 12, 3);
            h += smooth(6.2, 10, z) * (0.25 + 0.5 * fbm(x * 0.1, z * 0.1, seed + 30, 2));
            const pit = T && T.pitAt(x);
            if (pit) {
                const head = headZ(pit);
                const depth = 11 + 2.5 * fbm(x * 0.5, z * 0.2, seed + 78, 2);
                h = lerp(h, -depth, smooth(head, head + 3.0, z));
            }
            return h;
        };
        /** True where scenery would be standing in, or on the lip of, a ravine. */
        const overPit = (x, z, pad = 0.8) => Boolean(T && z > -15 && T.pitAt(x, pad));
        const onRock = (x, pad = 0.6) => Boolean(T && T.outcrops.some((o) => x > o.x0 - pad && x < o.x1 + pad));

        this.buildTerrain(this.x0, this.x1, (x, y, z) => {
            const n = 0.74 + 0.4 * fbm(x * 0.09, z * 0.11, seed + 2, 2);
            const rot = smooth(-5, -12, z) * 0.4 + smooth(5, 8, z) * 0.3;
            // Down a ravine the walls go dark quickly.
            const deep = lerp(1, 0.28, smooth(-0.3, -7, y));
            return [n * lerp(1, 0.8, rot) * deep, n * deep, n * lerp(1, 0.9, rot) * deep];
        });
        this.stdMaterials('medieval_blocks_02', 0x70787a);
        this.mat('bark', () => this.pbr('bark_brown_02', { color: [0.62, 0.64, 0.66], normalScale: 1.3, envMapIntensity: 0.25 }));
        this.mat('barkFar', () => this.pbr('bark_brown_02', { color: [0.42, 0.46, 0.48], envMapIntensity: 0.15 }), { cast: false });
        this.mat('vine', () => this.flat(0x121816, { roughness: 1 }), { cast: false });
        this.mat('crag', () => this.pbr('rock_boulder_dry', { color: [0.66, 0.72, 0.72], normalScale: 1.25, envMapIntensity: 0.3 }));
        this.mat('fungus', () => {
            const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.07, 1.0, 0.76), vertexColors: true, fog: false });
            this.disposables.push(m);
            return m;
        }, { cast: false, receive: false });

        // --- The rocks and ravines of the path -----------------------------------------
        if (T) {
            for (const oc of T.outcrops) {
                this.laneOutcrop('crag', oc);
                // Loose boulders heaped against the back and the broken front of each outcrop.
                for (let x = oc.x0 - 0.8; x < oc.x1 + 0.8; x += 1.1 + rng() * 1.2) {
                    const s = 0.5 + rng() * 0.9;
                    const bz = -4.6 - rng() * 2.6;
                    this.addModel(rng() < 0.5 ? 'namaqualand_boulder_05' : 'namaqualand_boulder_02', x, T.surface(x) * 0.6 + this.heightFn(x, bz) - 0.2 * s, bz, rng() * 6.283, s, { color: 0x56605e });
                    if (rng() < 0.6) {
                        const fz = 5.0 + rng() * 1.6;
                        this.addModel('namaqualand_boulder_03', x + rng(), this.heightFn(x, fz) - 0.1, fz, rng() * 6.283, 0.4 + rng() * 0.5, { color: 0x2c3432, shadow: false });
                    }
                }
            }
            // Glowing caps along every edge a foot can go over: the top of each rock face...
            for (const b of T.breaks()) {
                const hi = Math.max(T.surface(b - 0.05), T.surface(b + 0.05));
                const lo = Math.min(T.surface(b - 0.05), T.surface(b + 0.05));
                if (T.pitAt(b, 0.05) || hi - lo < 0.3) continue;
                const side = T.surface(b - 0.05) > T.surface(b + 0.05) ? -1 : 1; // which way the high ground lies
                for (let z = -3.9; z < 4.3; z += 1.1 + rng() * 1.5) {
                    this.fungus(b + side * (0.14 + rng() * 0.2), hi - 0.01, z, 0.035 + rng() * 0.035, { count: 2 + Math.floor(rng() * 2), tone: 0.8 });
                }
            }
            // ...and both lips of each ravine, with more of it glowing down the walls into the dark.
            for (const pit of pits) {
                const head = headZ(pit);
                const mid = (pit.x0 + pit.x1) / 2;
                for (const [lip, side] of [[pit.x0, -1], [pit.x1, 1]]) {
                    const gy = T.surface(lip + side * 0.05);
                    for (let z = head + 3.4; z < 5.2; z += 0.7 + rng() * 0.9) {
                        this.fungus(lip + side * (0.1 + rng() * 0.22), gy + (z < -4 ? this.heightFn(lip + side * 0.3, z) : 0) - 0.01, z, 0.04 + rng() * 0.04, { count: 2 + Math.floor(rng() * 2) });
                    }
                    for (let i = 0; i < 18; i++) {
                        const d = rng() * rng() * 8;
                        const z = lerp(head + 3.6, 5.6, rng());
                        this.fungus(lip - side * 0.03, -0.25 - d, z, 0.06 + rng() * 0.09, { count: 2 + Math.floor(rng() * 2), roll: side * 1.5708, tone: lerp(1.0, 0.45, d / 8) });
                    }
                }
                for (let i = 0; i < 12; i++) {
                    const px = lerp(pit.x0 + 0.3, pit.x1 - 0.3, rng());
                    const py = -1 - rng() * 6;
                    // The head wall leans, so set each cap on the ground actually there.
                    let pz = head + 0.4;
                    while (pz < head + 3 && this.heightFn(px, pz) > py) pz += 0.2;
                    this.fungus(px, py, pz + 0.02, 0.08 + rng() * 0.12, { count: 3, pitch: 1.2, tone: 0.7 });
                }
                // A cold light in the ravine's throat, mist lying in it and wisps climbing out.
                this.fireSources.push({ x: mid, y: -1.4, z: 0.6, intensity: 36, phase: mid, w: 0, color: 0x52ffd2 });
                for (let i = 0; i < 9; i++) {
                    this.mists.push(lerp(pit.x0, pit.x1, rng()), -1.2 - rng() * 3.5, lerp(head + 4, 5, rng()), rng(), 1.2 + rng() * 0.9, 0.03 + rng() * 0.02, 1 + rng());
                }
                for (let i = 0; i < 26; i++) {
                    this.wisps.push(lerp(pit.x0 + 0.2, pit.x1 - 0.2, rng()), -3 + rng() * 5.2, lerp(head + 4, 4.6, rng()), rng(), 0.5 + rng() * 0.6, 0.2 + rng() * 0.25, 0.9);
                }
                // A lamp hung over each lip, so the gap can be judged.
                this.lantern(pit.x0 - 1.3, 3.1 + T.surface(pit.x0 - 0.1) + rng() * 0.4, -4.3, 28);
                this.lantern(pit.x1 + 1.4, 3.2 + T.surface(pit.x1 + 0.1) + rng() * 0.4, -4.4, 28);
            }
        }

        // --- The dead wood, in three depth layers ----------------------------------------
        const barkTint = (dark = 1) => (px, py, pz) => {
            const n = (0.62 + 0.5 * fbm(px * 0.8 + pz * 0.4, py * 0.3, seed + 3, 2)) * dark;
            return [n * 0.94, n, n * 1.04];
        };
        const BOSS_TREE = bossX + 5;
        const heroTrunks = [];
        for (let x = this.minX - 44; x < this.maxX + 48; x += 5.6 + rng() * 4.8) {
            const z = -6.0 - rng() * 2.8;
            if (overPit(x, z, 1.6) || Math.abs(x - BOSS_TREE) < 4.5) continue;
            const r = 0.45 + rng() * rng() * 0.7;
            this.trunk('bark', x, z, 20, r, { lean: (rng() - 0.5) * 0.09, leanYaw: rng() * 6.283, radial: 14, tint: barkTint() });
            heroTrunks.push({ x, z, r });
        }
        this.trunk('bark', BOSS_TREE, -8.8, 22, 2.3, { radial: 18, flare: 1.2, tint: barkTint() });
        heroTrunks.push({ x: BOSS_TREE, z: -8.8, r: 2.3 });
        for (let i = 0; i < 70; i++) {
            const x = lerp(this.minX - 50, this.maxX + 54, (i + rng()) / 70);
            const z = -9.8 - rng() * 15;
            if (overPit(x, z, 1.2) || (Math.abs(x - BOSS_TREE) < 3.8 && z > -12.5)) continue;
            this.trunk('bark', x, z, 22, 0.32 + rng() * 0.55, { lean: (rng() - 0.5) * 0.12, leanYaw: rng() * 6.283, radial: 9, tint: barkTint(0.8) });
        }
        const farTint = () => 0.6;
        for (let i = 0; i < 120; i++) {
            const x = lerp(this.minX - 70, this.maxX + 74, (i + rng()) / 120);
            const z = -25 - rng() * rng() * 60;
            this.trunk('barkFar', x, z, 26, 0.4 + rng() * 0.8, { lean: (rng() - 0.5) * 0.1, leanYaw: rng() * 6.283, radial: 6, tint: farTint, flare: 0.6 });
        }
        // Bare boughs clawing out over the path, roots, and shelves of the glowing fungus up every trunk.
        const dead = () => 0.55;
        for (const t of heroTrunks) {
            const boughs = 1 + Math.floor(rng() * 3);
            for (let k = 0; k < boughs; k++) {
                const y0 = 3.6 + rng() * 4.5;
                const dirX = rng() < 0.5 ? -1 : 1;
                const len = 2.2 + rng() * 2.6 + t.r;
                const fwd = 0.5 + rng() * 1.6;
                const pts = [
                    V3(t.x, y0, t.z),
                    V3(t.x + dirX * len * 0.4, y0 + 0.5 + rng() * 0.5, t.z + fwd * 0.4),
                    V3(t.x + dirX * len * 0.75, y0 + 0.4 + rng() * 0.9, t.z + fwd * 0.8),
                    V3(t.x + dirX * len, y0 - 0.2 + rng() * 1.4, t.z + fwd),
                ];
                this.limb('bark', pts, 0.09 + t.r * 0.12, 0.02, { tint: dead });
                // A twig or two off each bough.
                const tw = pts[2];
                this.limb('bark', [V3(tw.x, tw.y, tw.z), V3(tw.x + dirX * 0.5, tw.y - 0.5 - rng() * 0.5, tw.z + 0.3), V3(tw.x + dirX * 0.7, tw.y - 1.1 - rng() * 0.6, tw.z + 0.35)], 0.035, 0.008, { radial: 4, tint: dead });
            }
            const roots = 2 + Math.floor(rng() * 2);
            for (let k = 0; k < roots; k++) {
                const yaw = rng() * 6.283;
                const len = 1.5 + rng() * 2 + t.r;
                const pts = [];
                for (let j = 0; j <= 4; j++) {
                    const u = j / 4;
                    const d = t.r * 0.8 + u * len;
                    const px = t.x + Math.cos(yaw) * d;
                    const pz = Math.min(t.z + Math.sin(yaw) * d, -4.3);
                    pts.push(V3(px, this.heightFn(px, pz) + 0.26 * (1 - u) * (1 + t.r) - 0.16 * u - 0.02, pz));
                }
                if (pts.some((q) => overPit(q.x, q.z, 0.3))) continue;
                this.limb('bark', pts, 0.09 + t.r * 0.13, 0.03, { tint: dead });
            }
            const gy = this.heightFn(t.x, t.z);
            const shelves = 3 + Math.floor(rng() * 5) + (t.r > 2 ? 14 : 0);
            for (let k = 0; k < shelves; k++) {
                const a = 0.5 + rng() * 2.1; // the side of the trunk turned to the path
                const y = gy + 0.4 + rng() * rng() * (t.r > 2 ? 8 : 5.5);
                const rr = t.r * (1 - 0.38 * (y - gy) / 20) * 1.02;
                this.fungus(t.x + Math.cos(a) * rr, y, t.z + Math.sin(a) * rr, 0.07 + rng() * 0.1 + (t.r > 2 ? 0.07 : 0), { count: 2 + Math.floor(rng() * 2), pitch: 0.5 * Math.sin(a), roll: -0.5 * Math.cos(a), tone: 0.9 });
            }
        }
        // Rope and creeper hanging out of the dark.
        for (let i = 0; i < 40; i++) {
            const x = lerp(this.minX - 30, this.maxX + 34, (i + rng()) / 40);
            const z = -4.4 - rng() * 9;
            const bottom = 3.8 + rng() * 3.4;
            const sway = (rng() - 0.5) * 1.2;
            this.limb('vine', [V3(x, 15, z), V3(x + sway * 0.3, 10, z + 0.2), V3(x + sway, bottom + 2, z), V3(x + sway * 1.1, bottom, z + 0.1)], 0.045, 0.016, { radial: 4 });
        }

        // --- The floor of the wood --------------------------------------------------------
        const span0 = this.minX - 34;
        const span1 = this.maxX + 38;
        const scale = (this.maxX - this.minX) / 98; // counts were tuned on a 98 m stage
        this.grassField(Math.round(1500 * scale), () => {
            const px = lerp(span0, span1, rng());
            const pz = lerp(-4.5, -15, rng() * rng());
            if (overPit(px, pz) || onRock(px, 0.2)) return null;
            return fbm(px * 0.18, pz * 0.22, seed + 41, 2) > 0.42 ? [px, pz, 0.7 + rng() * 0.6] : null;
        }, { height: 0.62, width: 0.05, blades: 11, colorA: 0x10201c, colorB: 0x20362e, amp: 0.05, spread: 0.1, tip: 1.0, min: 0.3 });
        this.grassField(Math.round(520 * scale), () => {
            const px = lerp(span0 + 10, span1 - 10, rng());
            const pz = lerp(5.0, 8.8, rng());
            if (overPit(px, pz) || onRock(px, 0.2)) return null;
            return fbm(px * 0.18, pz * 0.22, seed + 43, 2) > 0.4 ? [px, pz, 0.7 + rng() * 0.5] : null;
        }, { height: 0.55, width: 0.05, blades: 11, colorA: 0x080f0e, colorB: 0x101c1a, amp: 0.05, spread: 0.1, tip: 0.9, min: 0.3 });
        this.grassField(Math.round(1600 * scale), () => {
            const px = lerp(span0, span1, rng());
            const pz = rng() < 0.3 ? lerp(4.6, 8.4, rng()) : lerp(-4.4, -12, rng());
            if (overPit(px, pz) || onRock(px, 0.2)) return null;
            return fbm(px * 0.2, pz * 0.2, seed + 51, 2) > 0.44 ? [px, pz] : null;
        }, { height: 0.3, colorA: 0x16221c, colorB: 0x2a3a30, amp: 0.08, blades: 6 });
        const place = (count, z0, z1, cb) => this.scatter(Math.round(count * scale), this.minX - 40, this.maxX + 44, z0, z1, (px, pz, y) => {
            if (!overPit(px, pz, 1.0)) cb(px, pz, y);
        });
        place(60, -4.8, -12, (px, pz, y) => {
            const s = 0.5 + rng() * 1.1;
            this.addModel(rng() < 0.5 ? 'namaqualand_boulder_05' : 'namaqualand_boulder_02', px, y - 0.12 * s, pz, rng() * 6.283, s, { color: 0x4c5856 });
        });
        place(30, -4.8, -13, (px, pz, y) => {
            const s = 0.28 + rng() * 0.3;
            this.addModel('rock_moss_set_01', px, y + 0.1 * s, pz, rng() * 6.283, s, { color: 0x6c807a });
        });
        place(22, -5.0, -10, (px, pz, y) => this.addModel('dead_tree_trunk_02', px, y - 0.14, pz, rng() * 6.283, 1.1 + rng() * 0.8, { color: 0x5a5c58 }));
        place(30, -4.6, -9, (px, pz, y) => this.addModel('dead_tree_trunk', px, y + 0.02, pz, rng() * 6.283, 0.8 + rng() * 0.8, { color: 0x56564e, shadow: false }));
        place(20, -5.0, -10, (px, pz, y) => this.addModel('tree_stump_01', px, y - 0.08, pz, rng() * 6.283, 0.9 + rng() * 0.8, { color: 0x5c5e56 }));
        place(30, -4.7, -12, (px, pz, y) => this.addModel('wild_rooibos_bush', px, y - 0.04, pz, rng() * 6.283, 1.0 + rng() * 1.0, { color: 0x2c342c }));
        place(40, 4.9, 8.6, (px, pz, y) => {
            const k = rng();
            if (k < 0.3) this.addModel('wild_rooibos_bush', px, y - 0.04, pz, rng() * 6.283, 0.9 + rng() * 0.7, { color: 0x1c221e, shadow: false });
            else if (k < 0.75) this.addModel('namaqualand_boulders_01', px, y - 0.03, pz, rng() * 6.283, 0.5 + rng() * 0.6, { color: 0x343c3a, shadow: false });
            else this.addModel('dead_tree_trunk', px, y + 0.02, pz, rng() * 6.283, 0.8 + rng() * 0.6, { color: 0x3a3a34, shadow: false });
        });
        // The glow is everywhere underfoot off the path: on the logs, the stumps, the bare ground.
        place(150, -4.4, -13, (px, pz, y) => {
            if (onRock(px, 0)) return;
            this.fungus(px, y - 0.01, pz, 0.035 + rng() * 0.06, { count: 2 + Math.floor(rng() * 3), tone: 0.75 });
        });
        place(34, 4.6, 7.2, (px, pz, y) => {
            if (onRock(px, 0)) return;
            this.fungus(px, y - 0.01, pz, 0.035 + rng() * 0.04, { count: 3, tone: 0.5 });
        });

        // --- Fire: watch-braziers where the Horde made its stands, lamps strung between ------
        for (const lx of locks) {
            if (lx === bossX) continue;
            this.brazier(lx - 4.6, -5.1, { scale: 0.95, light: 46 });
            this.brazier(lx + 5.2, -5.2, { scale: 0.95, light: 46 });
        }
        for (let x = this.minX + 4; x < this.maxX - 2; x += 9 + rng() * 5) {
            if (overPit(x, 0, 3.5) || locks.some((lx) => Math.abs(lx - x) < 7) || Math.abs(x - bossX) < 9) continue;
            this.lantern(x, 3.0 + (T ? T.surface(x) : 0) + rng() * 0.7, -4.2 - rng() * 0.8, 24);
        }
        // The Lamplighter's own ground: a great fire before the oldest tree, hung about with lamps.
        this.bonfire(bossX + 0.5, -5.8, 1.6, 64);
        for (const [dx, y, z] of [[-7.5, 3.4, -4.4], [-3.2, 4.2, -5.0], [3.4, 3.9, -5.6], [7.6, 3.3, -4.5], [5.4, 5.0, -7.6]]) this.lantern(bossX + dx, y, z, 26);
        this.rubble(bossX - 6, -6.4, 9, 1.4, 0x4c5856, 0.9);
        this.rubble(bossX + 9, -6.2, 8, 1.3, 0x4c5856, 0.8);

        // --- What still hangs overhead: rags of dead leaf and moss along the top of the frame ----
        const fringe = [];
        for (let pass = 0; pass < 2; pass++) {
            for (let x = this.minX - 40; x < this.maxX + 44; x += 2.6 + rng() * 2.6) {
                const k = rng();
                const z = k < 0.4 ? -3.6 - rng() * 4 : k < 0.75 ? -8 - rng() * 8 : -17 - rng() * 18;
                const dist = 13 - z;
                const top = 4.6 + dist * 0.125;
                const s = 3.6 + rng() * 3 + dist * 0.07;
                fringe.push({ x, y: top + s * (0.26 + rng() * 0.34), z, s, yaw: (rng() - 0.5) * 0.9, pitch: (rng() - 0.5) * 0.4, tone: (0.4 + rng() * 0.5) * (z < -16 ? 0.5 : 1) });
            }
        }
        this.leafClumps(fringe, { cast: false, color: 0x0c1412 });

        // --- Air: ground mist, drifting spores ------------------------------------------------
        const nMist = Math.round(58 * scale);
        for (let i = 0; i < nMist; i++) {
            const px = lerp(this.minX - 30, this.maxX + 34, (i + rng()) / nMist);
            const pz = lerp(-12, 6, rng());
            if (overPit(px, pz, 0)) continue;
            this.mists.push(px, this.heightFn(px, pz) - 0.2, pz, rng(), 1.4 + rng() * 1.3, 0.03 + rng() * 0.02, 2 + rng() * 2);
        }
        const nMote = Math.round(150 * scale);
        for (let i = 0; i < nMote; i++) {
            const px = lerp(this.minX - 24, this.maxX + 28, rng());
            const pz = lerp(-10, 7, rng());
            this.motes.push(px, Math.max(0, this.heightFn(px, pz)) + 0.3 + rng() * 2.6, pz, rng(), 0.6 + rng() * 0.8, 0.2 + rng() * 0.3, rng() * 0.6);
        }
    }

    // -----------------------------------------------------------------------
    // 5. The Raiders' Feast
    // -----------------------------------------------------------------------
    build_camp() {
        const seed = this.seed;
        this.heightFn = (x, z) => {
            const lb = this.laneBlend(z);
            let h = (fbm(x * 0.05, z * 0.06, seed, 3) - 0.5) * 0.7 * lb;
            h += smooth(-44, -110, z) * (3 + 11 * fbm(x * 0.014, z * 0.02, seed + 6, 3));
            h += smooth(-90, -150, z) * ridged(x * 0.012, z * 0.01, seed + 11, 3) * 12;
            return h;
        };
        this.buildTerrain(this.x0, this.x1, (x, y, z) => 0.82 + 0.3 * fbm(x * 0.08, z * 0.08, seed + 3, 2));
        this.stdMaterials('medieval_blocks_02', 0x9a948c, { woodColor: 0x7a6a5a });
        const rng = this.rng;
        const cloths = [
            makeClothTexture('#a08a64', '#6e2a22', 11),
            makeClothTexture('#7a2a24', '#3a1612', 12),
            makeClothTexture('#8c8474', null, 13),
            makeClothTexture('#5c5248', '#a8905c', 14),
        ];
        cloths.forEach((tex, i) => {
            this.disposables.push(tex);
            this.mat(`cloth${i}`, () => this.flat(0xffffff, { map: tex, roughness: 0.95, side: THREE.DoubleSide }));
        });
        const bannerMat = this.makeBannerMaterial('#5a1210', '#c8a060');

        // Tent rows
        const tents = [];
        for (const [zRow, n, rMin, rMax] of [[-8.2, 13, 1.7, 2.4], [-14.5, 15, 2.0, 3.0], [-22, 16, 2.2, 3.4], [-31, 16, 2.4, 3.8]]) {
            for (let i = 0; i < n; i++) {
                const px = lerp(this.minX - 46, this.maxX + 50, (i + 0.2 + rng() * 0.6) / n);
                const pz = zRow - rng() * 3.2;
                const r = lerp(rMin, rMax, rng());
                if (tents.some((t) => Math.hypot(t[0] - px, t[1] - pz) < t[2] + r + 0.8)) continue;
                tents.push([px, pz, r]);
                this.tent(px, pz, r, r * (1.05 + rng() * 0.35), `cloth${Math.floor(rng() * 4)}`, (rng() - 0.5) * 1.4);
            }
        }
        // Bonfires between the tents, feast clutter around them
        const fires = [];
        for (let i = 0; i < 9; i++) {
            let px = lerp(this.minX + 2, this.maxX - 2, (i + 0.5) / 9) + (rng() - 0.5) * 4;
            let pz = -5.8 - rng() * 1.6;
            for (let tries = 0; tries < 8 && tents.some((t) => Math.hypot(t[0] - px, t[1] - pz) < t[2] + 1.5); tries++) px += 1.6;
            fires.push([px, pz]);
            this.bonfire(px, pz, 1.35 + rng() * 0.5, 62);
            this.lootPile(px + (rng() < 0.5 ? -2.6 : 2.6), pz - 0.5, 6, 1.3);
            // Log seats
            for (let k = 0; k < 2; k++) {
                const a = rng() * 3.14 + 3.14;
                this.addModel('dead_tree_trunk', px + Math.cos(a) * 2.2, this.heightFn(px, pz), pz + Math.sin(a) * 1.0 - 0.6, a + 1.57, 0.8);
            }
        }
        for (let i = 0; i < 9; i++) {
            const px = lerp(this.minX - 30, this.maxX + 34, (i + rng()) / 9);
            const pz = -16 - rng() * 14;
            if (tents.some((t) => Math.hypot(t[0] - px, t[1] - pz) < t[2] + 1.6)) continue;
            this.bonfire(px, pz, 1.8 + rng() * 0.8, 0);
        }
        // Loot heaps taken from the cities
        for (let i = 0; i < 16; i++) {
            const px = lerp(this.minX - 20, this.maxX + 24, (i + rng()) / 16);
            const pz = -5 - rng() * 5;
            if (tents.some((t) => Math.hypot(t[0] - px, t[1] - pz) < t[2] + 0.9)) continue;
            this.lootPile(px, pz, 4 + Math.floor(rng() * 4), 1.1);
        }
        // Banners
        for (let i = 0; i < 14; i++) {
            const px = lerp(this.minX - 20, this.maxX + 24, (i + rng() * 0.7) / 14);
            const pz = -5.2 - rng() * 9;
            if (tents.some((t) => Math.hypot(t[0] - px, t[1] - pz) < t[2] + 0.5)) continue;
            this.banner(px, pz, 4.2 + rng() * 1.4, bannerMat, (rng() - 0.5) * 0.8);
        }
        // Outer palisade behind the camp
        this.palisade(this.minX - 60, this.maxX + 64, -40, { h: 3.4, gapEvery: 60, wobble: 0.5 });
        // Torches on poles along the lane edge
        for (let i = 0; i < 7; i++) {
            const px = lerp(this.minX + 8, this.maxX - 4, i / 6) + 6;
            if (tents.some((t) => Math.hypot(t[0] - px, t[1] + 4.6) < t[2] + 0.4) || fires.some((f) => Math.abs(f[0] - px) < 3)) continue;
            this.brazier(px, -4.7, { scale: 0.95, light: 40 });
        }
        this.scatter(50, this.minX - 30, this.maxX + 34, 4.8, 7.6, (px, pz, y) => {
            this.addModel(rng() < 0.6 ? 'namaqualand_boulders_01' : 'namaqualand_rocks_01', px, y - 0.03, pz, rng() * 6.28, 0.5 + rng() * 0.6, { shadow: false });
        });
        this.scatter(30, this.minX - 50, this.maxX + 54, -42, -70, (px, pz, y) => {
            const s = 1.5 + rng() * 3;
            this.addModel('namaqualand_boulder_03', px, y - 0.3 * s, pz, rng() * 6.28, s);
        });
        this.grassField(1400, () => {
            const px = lerp(this.minX - 30, this.maxX + 34, rng());
            const pz = rng() < 0.4 ? lerp(4.6, 8, rng()) : lerp(-4.4, -38, rng());
            return fbm(px * 0.14, pz * 0.14, seed + 61, 2) > 0.5 ? [px, pz] : null;
        }, { height: 0.38, colorA: 0x6a5c3c, colorB: 0x9a8a58, amp: 0.07, blades: 5 });
    }

    // -----------------------------------------------------------------------
    // The Hall of Spoils. The arcade is open to a second, darker gallery.
    build_palace() {
        const rng = this.rng;
        this.shadowCenterZ = -3;
        this.stdMaterials('medieval_blocks_02', [1.25, 1.12, 1.03]);
        this.mat('limestone', () => this.pbr('large_sandstone_blocks', { color: [2.3, 2.19, 2.05], normalScale: 0.62 }));
        this.mat('marble', () => this.pbr('rock_boulder_dry', { color: [1.84, 1.73, 1.64], normalScale: 0.28, roughness: 0.79 }));
        this.mat('porphyry', () => this.pbr('rock_boulder_dry', { color: [0.45, 0.41, 0.48], normalScale: 0.32, roughness: 0.6 }));
        this.mat('brass', () => this.flat(0xdca558, { roughness: 0.39, metalness: 0.72 }));
        this.mat('redCloth', () => this.flat(0xb3261d, { side: THREE.DoubleSide }));
        this.mat('velvet', () => this.flat(0x721825, { side: THREE.DoubleSide }));
        const box = (mat, x, y, z, w, h, d, tone = 1) => {
            const geo = new THREE.BoxGeometry(w, h, d);
            this.addStatic(mat, prep(geo, trs(x, y, z), 3.5, () => tone), x);
        };
        const beams = [];
        const throne = this.stageDef.standard.x;
        const end = Math.ceil((this.maxX + 20) / 8) * 8;
        for (let x = -24; x <= end; x += 8) {
            const colonnade = x >= 24 && x <= 56;
            const market = x >= 80 && x <= 104;
            const broken = colonnade || x === 0 || x === 72 || x === 104 || x === 120;
            box('stone', x, 4.4, -14, 8, 9, 1.2, 0.21);
            box('stone', x, -0.23, -2, 8, 0.40, 24, 0.42);
            box('wood', x - 4, 7.95, -1, 0.48, 0.65, 20);
            if (broken) {
                // A breach above the arcade. The shaft and sunlit patch use the same light vector.
                for (const side of [-1, 1]) box('stone', x + side * 2.9, 8.7, -1, 2.2, 0.8, 20);
                box('stone', x, 8.7, 4.3, 3.6, 0.8, 9.4);
                box('stone', x, 8.7, -9, 3.6, 0.8, 4);
                // Ragged courses and a few snapped rafters interrupt the edge of the light.
                for (let j = 0; j < 7; j++) {
                    const side = j % 2 ? -1 : 1;
                    box('stone', x + side * 1.8, 8.5, -6.5 + j * 0.92, 0.45 + rng() * 1.15, 0.5, 0.9);
                }
                box('wood', x, 8.18, -4.8 + rng() * 2.7, 4.2, 0.25, 0.16);
                const run = 8.3 / this.sunDir.y;
                const bx = x - this.sunDir.x * run;
                const bz = -3.7 - this.sunDir.z * run;
                beams.push({ x: bx, z: bz, w: 3.4 });
                for (let i = 0; i < 22; i++) {
                    const k = rng() * run;
                    this.motes.push(bx + this.sunDir.x * k + (rng() - 0.5) * 3, this.sunDir.y * k, bz + this.sunDir.z * k + rng() - 0.5, rng(), 0.34, 0.12 + rng() * 0.18, 0.05);
                }
            } else {
                box('stone', x, 8.7, -1, 8, 0.8, 20);
            }

            this.palaceArch(x, box);
            const ruined = broken && x !== 120;
            this.palaceColumn(x - 4, -5.9, ruined);
            if (ruined) {
                this.rubble(x - 4, -5.8, 8, 1.65, 0xb8a997, 0.82);
                for (let i = 0; i < 6; i++) {
                    this.block('limestone', x - 5.5 + rng() * 3, -6.4 + rng() * 2, 0.3 + rng(), 0.24 + rng() * 0.55, 0.65, rng() * 3, { roll: rng() * 0.7 - 0.35 });
                }
            }
            if (market) {
                // The barred holding bays recede behind the moving wagons.
                for (let j = -7; j <= 7; j++) box('iron', x + j * 0.32, 1.86, -8.9, 0.065, 3.72, 0.08);
                for (const y of [0.42, 2.8, 3.68]) box('wood', x, y, -8.8, 5.4, 0.16, 0.22);
                this.lootPile(x - 1.3, -6.05, 5, 1.1);
            } else if (x % 16 === 0 || x >= 112) {
                this.palaceDrape(x, -8.6, x === throne ? 4.5 : 2.2, x === throne ? 6.4 : 4.8);
            }
            if (x % 16 === 8 || market) this.brazier(x + 1.7, -10.25, { scale: 0.88, light: 28 });

            // Worn flagstones with narrow recessed joints and darker edge courses.
            for (let row = -5; row <= 3; row++) {
                for (let col = 0; col < 4; col++) {
                    const tileX = x - 3 + col * 2 + Math.abs(row % 2);
                    const mat = Math.abs(row) === 2 ? 'porphyry' : 'marble';
                    const shade = (0.76 + rng() * 0.4) * (row < -2 ? 0.42 : 0.8);
                    box(mat, tileX, -0.07 - rng() * 0.005, row * 2, 1.977, 0.14, 1.976, shade);
                }
            }
            for (const z of [-3.12, 3.12]) {
                box('brass', x, 0.004, z, 8, 0.01, 0.055);
                box('brass', x, 0.004, z * 1.08, 8, 0.01, 0.027);
            }
            // Small chips have settled along the floor borders, outside the carriage track.
            for (let j = 0; j < (broken ? 55 : 14); j++) {
                const z = rng() < 0.58 ? 3.3 + rng() * 1.7 : -3.6 - rng() * 1.25;
                const size = 0.03 + 0.19 * rng() ** 2;
                this.block(j % 3 ? 'limestone' : 'porphyry', x + rng() * 8 - 4, z, size * 1.4, size * 0.49, size, rng() * Math.PI, { roll: rng() - 0.5 });
            }
        }
        this.lightShafts(beams, { top: 8.3, color: [1, 0.82, 0.57], strength: 0.23 });
        for (const x of [-19, end - 4]) box('stone', x, 4.2, -1, 1.2, 8.5, 24);
        for (const x of [2, 16, 27, 41, 54, 65, 77, 86, 98, 109, 118, throne - 3.5, throne + 3.5]) {
            this.brazier(x, -4.55, { light: 42, scale: 0.94 });
        }
        for (const x of [7, 13, 18]) {
            box('wood', x, 0.55, -4.8, 3.4, 0.22, 0.8);
            for (const dx of [-1.2, 1.2]) box('stone', x + dx, 0.22, -4.8, 0.32, 0.44, 0.72);
        }
        for (const x of [63, 69, 75]) {
            box('wood', x, 1.12, -5.35, 4.5, 0.24, 1.65);
            for (const dx of [-1.65, 1.65]) box('wood', x + dx, 0.5, -5.35, 0.32, 1.0, 1.3);
            this.addModel('ceramic_vase_03', x - 0.7, 1.24, -5.3, 0.3, 0.85);
            this.addModel('wicker_basket_01', x + 0.6, 1.24, -5.35, -0.5, 1.1);
            this.lootPile(x + 2.7, -5.2, 3, 0.6);
        }
        this.palaceThrone(throne, box);
        for (const v of this.terrain.vaults) this.palaceVault(v, box);
    }

    palaceArch(x, box) {
        const wall = new THREE.Shape();
        wall.moveTo(-4, 0);
        wall.lineTo(-2.95, 0);
        wall.absarc(0, 0, 2.95, Math.PI, 0, true);
        wall.lineTo(4, 0);
        wall.lineTo(4, 5.2);
        wall.lineTo(-4, 5.2);
        wall.closePath();
        const spandrel = new THREE.ExtrudeGeometry(wall, { depth: 1.5, bevelEnabled: false });
        this.addStatic('stone', prep(spandrel, trs(x, 3.2, -9.05), 3.5), x);
        for (const side of [-1, 1]) {
            box('stone', x + side * 3.4, 1.6, -8.3, 1.2, 3.2, 1.5);
            box('limestone', x + side * 2.8, 1.6, -8.1, 0.56, 3.2, 1.75);
            box('marble', x + side * 2.8, 3.1, -8.1, 0.86, 0.24, 2.02);
        }
        for (let i = 0; i < 13; i++) {
            const a = i * Math.PI / 13 + 0.004;
            const b = (i + 1) * Math.PI / 13 - 0.004;
            const key = i === 6;
            const inner = key ? 2.32 : 2.52;
            const outer = key ? 3.23 : 3.04;
            const wedge = new THREE.Shape();
            wedge.absarc(0, 0, inner, a, b, false);
            wedge.absarc(0, 0, outer, b, a, true);
            wedge.closePath();
            const geo = new THREE.ExtrudeGeometry(wedge, { depth: key ? 2.0 : 1.68, bevelSize: 0.012, bevelThickness: 0.022, bevelSegments: 1, curveSegments: 4 });
            const tone = 0.8 + this.rng() * 0.48;
            this.addStatic('marble', prep(geo, trs(x, 3.2, -8.95), 3.0, () => tone), x);
        }
    }

    palaceColumn(x, z, broken) {
        const h = broken ? 0.8 + this.rng() * 2.5 : 6.98;
        const shaft = new THREE.CylinderGeometry(0.48, 0.56, h, 64, 6);
        const p = shaft.attributes.position;
        for (let i = 0; i < p.count; i++) {
            const angle = Math.atan2(p.getX(i), p.getZ(i));
            const groove = 0.96 + 0.04 * Math.cos(angle * 16);
            const chip = broken && p.getY(i) > h * 0.49 ? 0.5 * p.getX(i) + 0.24 * Math.sin(5 * angle) : 0;
            p.setXYZ(i, p.getX(i) * groove, p.getY(i) + chip, p.getZ(i) * groove);
        }
        shaft.computeVertexNormals();
        this.addStatic('marble', prep(shaft, trs(x, h / 2 + 0.48, z), 2.8, (_, y) => 0.45 + 0.55 * smooth(0, 1.5, y)), x);
        const moulding = (y, r, height, mat) => {
            this.addStatic(mat, prep(new THREE.CylinderGeometry(r, r, height, 24), trs(x, y, z), 2.5), x);
        };
        moulding(0.15, 0.87, 0.3, 'porphyry');
        moulding(0.38, 0.71, 0.2, 'marble');
        moulding(0.52, 0.6, 0.09, 'brass');
        if (!broken) {
            moulding(7.32, 0.56, 0.12, 'brass');
            moulding(7.57, 0.74, 0.38, 'marble');
        }
    }

    palaceDrape(x, z, width, height) {
        const cloth = new THREE.PlaneGeometry(width, height, 48, 32);
        const p = cloth.attributes.position;
        const uv = cloth.attributes.uv;
        for (let i = 0; i < p.count; i++) {
            const u = uv.getX(i);
            const v = uv.getY(i);
            const fold = Math.sin(u * 34) + 0.35 * Math.sin(u * 57);
            const rip = v === 0 ? this.rng() * 0.34 : 0;
            p.setXYZ(i, p.getX(i), p.getY(i) + rip - 0.2 * Math.sin(u * Math.PI), fold * (0.13 + v * 0.06));
        }
        cloth.computeVertexNormals();
        const embroidery = (px, py) => {
            const edge = width / 2 - Math.abs(px - x);
            const hem = py - (6.2 - height);
            return Math.abs(edge - 0.14) < 0.055 || Math.abs(hem - 0.35) < 0.075 ? [4.2, 37, 5.4] : 1;
        };
        this.addStatic('velvet', prep(cloth, trs(x, 6.2 - height / 2, z), 0, embroidery), x);
    }

    palaceThrone(x, box) {
        for (let i = 0; i < 3; i++) {
            const depth = 4.1 - i * 0.78;
            box('porphyry', x, 0.14 + i * 0.28, -7.7 + depth / 2, 7.5 - i, 0.28, depth);
            box('brass', x, 0.23 + i * 0.28, -7.7 + depth, 7.5 - i, 0.04, 0.025);
        }
        box('marble', x, 1.16, -5.97, 1.95, 0.64, 1.45);
        box('velvet', x, 1.55, -5.97, 1.75, 0.16, 1.38);
        box('porphyry', x, 2.56, -6.72, 2.1, 3.4, 0.38);
        box('velvet', x, 2.64, -6.5, 1.8, 2.6, 0.16);
        for (const side of [-1, 1]) {
            box('brass', x + side * 1.04, 2.67, -6.7, 0.12, 3.7, 0.56);
            box('marble', x + side * 0.95, 1.52, -5.92, 0.29, 0.9, 1.43);
            box('brass', x + side * 0.95, 2, -5.92, 0.35, 0.12, 1.44);
        }
        // The same sunburst is set in the audience floor and the crown of the throne.
        for (const floor of [true, false]) {
            const matrix = floor ? trs(x - 8, 0.014, 0, 0, 2.5, 2.5, 1, -Math.PI / 2) : trs(x, 4.16, -6.34);
            for (const [r, mat] of [[0.99, 'brass'], [0.96, 'porphyry'], [0.83, 'brass'], [0.81, 'marble'], [0.23, 'brass']]) {
                const disc = new THREE.CircleGeometry(r, 48);
                disc.translate(0, 0, (1 - r) * 0.045);
                this.addStatic(mat, prep(disc, matrix, 2.8), x);
            }
            for (let i = 0; i < 16; i++) {
                const ray = new THREE.CircleGeometry(0.78, 3);
                ray.scale(0.6, 0.13, 1).translate(0.31, 0, 0.027).rotateZ(i * Math.PI / 8);
                this.addStatic('brass', prep(ray, matrix), x);
            }
        }
        this.standard = this.banner(x, this.stageDef.standard.z, 3.1, this.makeBannerMaterial('#214b70', '#f6ce76'));
    }

    palaceVault(v, box) {
        const { x, z, width, depth, h } = v;
        const pillar = v.kind === 'pillar';
        if (pillar) {
            const shaft = new THREE.CylinderGeometry(1, 1, depth, 48, 5);
            const vertices = shaft.attributes.position;
            for (let i = 0; i < vertices.count; i++) {
                const a = Math.atan2(vertices.getX(i), vertices.getZ(i));
                const groove = 0.95 + 0.05 * Math.cos(a * 12);
                const y = vertices.getY(i);
                const rim = Math.hypot(vertices.getX(i), vertices.getZ(i)) > 0.9;
                const crack = y > depth * 0.49 && rim ? 0.14 * Math.sin(3 * a) + 0.08 * Math.cos(7 * a) : 0;
                vertices.setXYZ(i, vertices.getX(i) * groove, y + crack, vertices.getZ(i) * groove);
            }
            shaft.computeVertexNormals();
            const transform = trs(x, h / 2, z, 0, width / 2, 1, h / 2, Math.PI / 2);
            this.addStatic('marble', prep(shaft, transform, 2.1), x);
            for (const offset of [0.09, 0.24]) {
                const collar = new THREE.CylinderGeometry(1.04, 1.04, 0.095, 24);
                collar.translate(0, offset - depth / 2, 0);
                this.addStatic('brass', prep(collar, transform), x);
            }
        } else {
            for (const side of [-1, 1]) {
                const centre = z + side * depth / 4;
                box('wood', x, h / 2, centre, width, h, depth / 2 - 0.05);
                box('iron', x, h * 0.75, centre, width + 0.02, 0.055, depth / 2 - 0.03);
                for (const sign of [-1, 1]) {
                    box('brass', x, h / 2, centre + sign * depth * 0.16, width + 0.035, h + 0.02, 0.09);
                    box('brass', x + sign * width / 2, h * 0.71, centre, 0.06, 0.23, 0.16);
                }
            }
            for (let i = 0; i < 52; i++) {
                const px = x + (this.rng() - 0.5) * 3.5;
                const pz = z + (this.rng() - 0.5) * depth;
                const coin = new THREE.CylinderGeometry(0.064, 0.064, 0.018, 10);
                this.addStatic('brass', prep(coin, trs(px, this.terrain.surface(px, pz) + 0.02, pz, 0, 1, 1, 1, 0, this.rng() * 0.18)), px);
            }
        }
        // Drape a torn strip over both faces so the vault cue reads in either direction.
        const strip = new THREE.PlaneGeometry(1, 1, 20, 8);
        const p = strip.attributes.position;
        const uv = strip.attributes.uv;
        for (let i = 0; i < p.count; i++) {
            const a = (uv.getX(i) - 0.5) * Math.PI;
            const v = uv.getY(i);
            const sx = pillar ? Math.sin(a) : clampN(a, -1, 1);
            const sy = pillar ? Math.cos(a) : 1 - Math.max(0, Math.abs(a) - 1) * 1.8;
            const ripple = 0.018 * Math.sin(v * 13 + a);
            p.setXYZ(i, sx * (width / 2 + 0.035), h / 2 + sy * (h / 2 + 0.044) + ripple, (0.5 - v) * 0.54 + 0.07 * a);
        }
        strip.computeVertexNormals();
        this.addStatic('redCloth', prep(strip, trs(x, 0, z)), x);
    }

    build_stronghold() {
        const seed = this.seed;
        // The great gate, where the chapter has one: the last of the captives are held behind it.
        const gateDef = this.stageDef && this.stageDef.gate ? this.stageDef.gate : null;
        const GX = gateDef ? gateDef.x : 0;
        this.heightFn = (x, z) => {
            const lb = this.laneBlend(z);
            const off = gateDef ? Math.abs(x - GX) : 1e9;
            // The way up to the gate is trodden level, and so is the yard behind it.
            const path = smooth(8.5, 5.0, off) * smooth(-42, -34, z) * smooth(5, 3, z);
            const yard = smooth(16, 11.5, off) * smooth(-46, -38, z);
            let h = (fbm(x * 0.06, z * 0.07, seed, 3) - 0.5) * 0.9 * lb * (1 - path);
            // The fort stands on a hilltop: beyond the wall the ground falls away.
            h -= smooth(-13, -34, z) * 13 * (1 - yard);
            h += smooth(-50, -150, z) * (4 + ridged(x * 0.012, z * 0.011, seed + 7, 4) * 26);
            h -= smooth(7, 14, z) * 1.2;
            return h;
        };
        this.buildTerrain(this.x0, this.x1, (x, y, z, steep) => 0.8 + 0.3 * fbm(x * 0.09, z * 0.09, seed + 5, 2));
        this.stdMaterials('medieval_blocks_02', 0xa89488);
        const rng = this.rng;
        const grime = this.sootTint(0.5);
        const bannerMat = this.makeBannerMaterial('#1a1012', '#b02a1c');
        const rock = [0xa08a84, 0x8a7872, 0xb09890];

        // Curtain wall with towers; a breach or two shows the red dawn behind.
        const wallZ = -9.2;
        // The gatehouse takes its own stretch of the wall, and nothing may stand in the way up to it.
        const gL = gateDef ? GX - GATE.reach : Infinity;
        const gR = gateDef ? GX + GATE.reach : -Infinity;
        const onGatePath = (px, half = 6.5) => gateDef && Math.abs(px - GX) < half;
        const plainWall = (a, b, h) => {
            if (b - a > 0.25) this.fortWall('stone', a, b, wallZ, h, { tint: grime, broken: 0.12 });
        };
        let x = this.minX - 44;
        const end = this.maxX + 48;
        while (x < end) {
            const run = 11 + rng() * 7;
            const breach = rng() < 0.22;
            if (x + run <= gL || x >= gR) {
                if (!breach) {
                    this.fortWall('stone', x, x + run, wallZ, 4.6 + rng() * 0.6, { tint: grime, broken: 0.12 });
                } else {
                    this.ruinWall('stone', x + run / 2, wallZ, run, 4.6, 0, { thick: 1.5, broken: 1.0, tint: grime, tile: 3.4 });
                    this.rubble(x + run / 2, wallZ + 1.6, 10, run * 0.4, 0x8a7872, 1.5);
                }
            } else {
                // This run meets the gatehouse: sound wall up to its towers on either side.
                const h = 4.6 + rng() * 0.6;
                plainWall(x, Math.min(x + run, gL), h);
                plainWall(Math.max(x, gR), x + run, h);
            }
            x += run;
            if (x + 1.8 < gL - 2.8 || x + 1.8 > gR + 2.8) {
                this.tower('stone', x + 1.8, wallZ - 0.6, 4.2 + rng() * 0.8, 7.6 + rng() * 2.6, { tint: grime });
                this.brazier(x + 1.8, wallZ + 2.2, { scale: 1.15, light: 56 });
                this.banner(x - 0.9, wallZ + 1.0, 5.6, bannerMat, 0.2);
                this.banner(x + 4.6, wallZ + 1.0, 5.6, bannerMat, -0.2);
            } else {
                // Too near the gatehouse for a tower of its own: the wall runs on in its place.
                plainWall(x - 0.2, Math.min(x + 4.0, gL), 4.9);
                plainWall(Math.max(x - 0.2, gR), x + 4.0, 4.9);
            }
            x += 3.8;
        }
        if (gateDef) this.greatGate(GX, wallZ, grime, bannerMat);
        // Siege debris in the yard
        this.scatter(46, this.minX - 30, this.maxX + 34, -4.7, -8, (px, pz, y) => {
            if (onGatePath(px)) return;
            const k = rng();
            if (k < 0.4) {
                const s = 0.5 + rng() * 1.1;
                this.addModel(rng() < 0.5 ? 'namaqualand_boulder_05' : 'namaqualand_boulder_02', px, y - 0.1 * s, pz, rng() * 6.28, s, { color: rock[Math.floor(rng() * 3)] });
            } else if (k < 0.6) {
                this.block('stone', px, pz, 0.6 + rng() * 0.5, 0.42, 0.5 + rng() * 0.3, rng() * 3, { tint: grime, roll: rng() * 0.3 });
            } else if (k < 0.8) {
                this.addModel('wooden_crate_02', px, y, pz, rng() * 6.28, 1.2);
            } else {
                this.addModel('wine_barrel_01', px, y, pz, rng() * 6.28, 1.05, { roll: rng() < 0.3 ? 1.57 : 0 });
            }
        });
        // Sharpened stakes facing the attackers
        for (let i = 0; i < 9; i++) {
            const px = lerp(this.minX + 4, this.maxX - 4, (i + rng() * 0.6) / 9);
            if (onGatePath(px + 0.85, 7.5)) continue;
            for (let k = 0; k < 5; k++) {
                const stake = new THREE.CylinderGeometry(0.03, 0.09, 1.9, 5);
                this.addStatic('wood', prep(stake, trs(px + k * 0.42, 0.6, -5.0 - (k % 2) * 0.25, 0, 1, 1, 1, 0.75, 0), 1.2), px);
            }
        }
        // Boulders and crags on the slope beyond the wall and far ridges
        this.scatter(40, this.minX - 60, this.maxX + 64, -16, -60, (px, pz, y) => {
            if (onGatePath(px, 19) && pz > -48) return;   // the prison yard is kept clear
            const s = 2 + rng() * 4;
            this.addModel(rng() < 0.6 ? 'namaqualand_boulder_03' : 'rock_face_01', px, y - 0.3 * s, pz, rng() * 6.28, s, { color: rock[Math.floor(rng() * 3)] });
        });
        // Foreground: parapet rubble
        this.scatter(50, this.minX - 20, this.maxX + 24, 4.9, 7.8, (px, pz, y) => {
            if (onGatePath(px, 11)) return;   // the way down from the gate is open
            const s = 0.35 + rng() * 0.6;
            this.addModel(rng() < 0.6 ? 'namaqualand_boulders_01' : 'namaqualand_boulder_05', px, y - 0.06 * s, pz, rng() * 6.28, s, { color: rock[1], shadow: false });
        });
        this.grassField(900, () => {
            const px = lerp(this.minX - 30, this.maxX + 34, rng());
            const pz = rng() < 0.4 ? lerp(4.6, 8, rng()) : lerp(-4.4, -8.2, rng());
            if (pz < 0 && onGatePath(px, 5)) return null;   // worn bare by everyone driven through the gate
            return fbm(px * 0.2, pz * 0.2, seed + 71, 2) > 0.52 ? [px, pz] : null;
        }, { height: 0.32, colorA: 0x5a4a3a, colorB: 0x8a7458, amp: 0.08, blades: 5 });
        // Distant signal fires on the ridges
        for (let i = 0; i < 6; i++) {
            const px = lerp(this.minX - 40, this.maxX + 44, (i + rng()) / 6);
            const pz = -30 - rng() * 20;
            this.addFire(px, this.heightFn(px, pz) + 0.3, pz, 2.4, { light: 0 });
            this.addSmokeColumn(px, this.heightFn(px, pz) + 1, pz, 4, 5, 1.4);
        }
    }

    /**
     * The great gate of the Warlord's fort: two towers, a double door barred from the outside
     * between them, and the prison yard behind. Everything of stone is merged scenery. The two
     * door leaves and the halves of the bar are objects of their own, listed in `this.gate`, so
     * that the last scene of the campaign can break them down (see finale.js).
     */
    greatGate(gx, wallZ, tint, bannerMat) {
        const rng = this.rng;
        const { half, height, towerW, towerH, barY, yardDepth } = GATE;
        const ground = this.heightFn(gx, wallZ);
        const doorZ = wallZ + 0.35;                 // the doors hang toward the outer face of the wall
        const backZ = wallZ - yardDepth;
        const stone = (geo, m) => this.addStatic('stone', prep(geo, m, 3.4, tint), gx);
        const iron = (geo, m) => this.addStatic('iron', prep(geo, m), gx);

        // Towers either side, a jamb and a buttress on each, and the gate block across the top.
        for (const side of [-1, 1]) {
            this.tower('stone', gx + side * (half + 0.3 + towerW / 2), wallZ - 0.5, towerW, towerH, { tint, taper: 0.94 });
            stone(new THREE.BoxGeometry(0.8, height + 0.5, 1.9), trs(gx + side * (half + 0.4), ground + (height + 0.5) / 2 - 0.3, wallZ));
            stone(new THREE.BoxGeometry(1.15, 3.4, 1.2), trs(gx + side * (half + 1.0), ground + 1.4, wallZ + 1.5));
            stone(new THREE.BoxGeometry(1.0, 1.3, 0.9), trs(gx + side * (half + 1.0), ground + 3.45, wallZ + 1.28, 0, 1, 1, 1, -0.42, 0));
            this.banner(gx + side * (half + 3.0), wallZ + 2.75, 8.6, bannerMat, side * -0.2);
            this.brazier(gx + side * (half + 1.7), wallZ + 3.5, { scale: 1.5, light: 62 });
        }
        const span = half * 2 + 1.6;
        stone(new THREE.BoxGeometry(span, 2.8, 2.1), trs(gx, ground + height + 1.35, wallZ));
        stone(new THREE.BoxGeometry(span + 0.5, 0.32, 2.6), trs(gx, ground + height + 2.9, wallZ));
        for (let i = 0; i < 9; i += 2) {
            stone(new THREE.BoxGeometry(span / 9, 0.95, 0.46), trs(gx + ((i + 0.5) / 9 - 0.5) * span, ground + height + 3.5, wallZ + 1.0));
        }
        stone(new THREE.BoxGeometry(span, 0.34, 3.6), trs(gx, ground - 0.12, wallZ + 0.7));
        // The Horde's device over the doors: a spiked iron boss.
        const faceZ = wallZ + 1.06;
        iron(new THREE.CylinderGeometry(1.05, 1.15, 0.12, 20), trs(gx, ground + height + 1.4, faceZ + 0.05, 0, 1, 1, 1, Math.PI / 2, 0));
        iron(new THREE.TorusGeometry(0.72, 0.07, 6, 20), trs(gx, ground + height + 1.4, faceZ + 0.14));
        iron(new THREE.ConeGeometry(0.2, 0.75, 8), trs(gx, ground + height + 1.4, faceZ + 0.44, 0, 1, 1, 1, Math.PI / 2, 0));
        for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            iron(new THREE.ConeGeometry(0.07, 0.3, 5), trs(gx + Math.cos(a) * 0.93, ground + height + 1.4 + Math.sin(a) * 0.93, faceZ + 0.22, 0, 1, 1, 1, Math.PI / 2, 0));
        }

        // The prison yard: walled in on three sides, with stockade pens and what the Horde stored there.
        this.fortWall('stone', gx - 16.4, gx + 16.4, backZ, 6.2, { tint, broken: 0.1 });
        this.tower('stone', gx + 2.6, backZ - 4.6, 8.6, 17.5, { tint });
        for (const side of [-1, 1]) {
            this.ruinWall('stone', gx + side * 15.6, wallZ - yardDepth / 2, yardDepth + 1.6, 5.4, Math.PI / 2, { thick: 1.3, broken: 0.22, tint, tile: 3.4 });
            this.palisade(gx + side * 9.6 - 4.2, gx + side * 9.6 + 4.2, wallZ - GATE.penDepth, { h: 3.1 });
            this.lootPile(gx + side * 11, wallZ - 19, 5, 2.4);
        }

        // --- the parts that move ---
        const woodMat = this.envMats.wood.material;
        const ironMat = this.envMats.iron.material;
        const piece = (geos, material) => {
            const merged = mergeGeometries(geos, false);
            for (const g of geos) g.dispose();
            merged.computeBoundingSphere();
            const m = new THREE.Mesh(merged, material);
            m.castShadow = true;
            m.receiveShadow = true;
            this.disposables.push(merged);
            return m;
        };
        // One leaf, in its own space: hung on the y axis, running out along x * dir, outer face toward +z.
        const buildLeaf = (dir) => {
            const wood = [];
            const metal = [];
            const planks = 6;
            const pw = half / planks;
            for (let i = 0; i < planks; i++) {
                const shade = 0.4 + rng() * 0.2;
                const h = height - rng() * 0.06;
                wood.push(prep(new THREE.BoxGeometry(pw - 0.014, h, 0.24 + rng() * 0.04), trs(dir * (i + 0.5) * pw, h / 2, 0), 3.6, () => shade));
            }
            // ledges across the back
            for (const y of [1.0, 3.8, 6.6]) {
                wood.push(prep(new THREE.BoxGeometry(half - 0.3, 0.3, 0.12), trs(dir * half / 2, y, -0.17), 3.6, () => 0.36));
            }
            // iron straps with a stud on every plank, an edge strip and a ring to haul on
            for (const y of [0.55, 2.75, 4.95, 7.05]) {
                metal.push(prep(new THREE.BoxGeometry(half - 0.06, 0.26, 0.05), trs(dir * half / 2, y, 0.15)));
                for (let i = 0; i < planks; i++) {
                    metal.push(prep(new THREE.ConeGeometry(0.075, 0.1, 6), trs(dir * (i + 0.5) * pw, y, 0.21, 0, 1, 1, 1, Math.PI / 2, 0)));
                }
            }
            metal.push(prep(new THREE.BoxGeometry(0.12, height - 0.1, 0.06), trs(dir * (half - 0.07), height / 2, 0.15)));
            metal.push(prep(new THREE.TorusGeometry(0.4, 0.055, 6, 18), trs(dir * (half - 0.85), 3.35, 0.24)));
            metal.push(prep(new THREE.CylinderGeometry(0.13, 0.16, 0.14, 10), trs(dir * (half - 0.85), 3.78, 0.2, 0, 1, 1, 1, Math.PI / 2, 0)));
            // the two brackets this leaf lends the bar: a piece of their own, torn off with it
            const hooks = [];
            for (const bx of [0.95, 2.75]) {
                hooks.push(prep(new THREE.BoxGeometry(0.18, 0.1, 0.62), trs(dir * bx, barY - 0.27, 0.44)));
                hooks.push(prep(new THREE.BoxGeometry(0.18, 0.5, 0.07), trs(dir * bx, barY - 0.05, 0.72)));
            }
            const brackets = piece(hooks, ironMat);
            const group = new THREE.Group();
            group.add(piece(wood, woodMat), piece(metal, ironMat), brackets);
            group.position.set(gx - dir * half, ground, doorZ);
            this.group.add(group);
            return { group, dir, hingeX: gx - dir * half, brackets };
        };
        const leaves = [buildLeaf(1), buildLeaf(-1)];
        // The bar: one great beam, already made in two halves so it can be broken at the middle.
        const barLen = half + 0.55;
        const bars = [-1, 1].map((side) => {
            const shade = 0.5 + rng() * 0.1;
            const beam = prep(new THREE.BoxGeometry(barLen, 0.4, 0.34), null, 3.6, () => shade);
            const cap = prep(new THREE.BoxGeometry(0.2, 0.46, 0.4), trs(side * (barLen / 2 - 0.25), 0, 0));
            const mesh = new THREE.Group();
            mesh.add(piece([beam], woodMat), piece([cap], ironMat));
            mesh.position.set(gx + side * barLen / 2, ground + barY, doorZ + 0.52);
            this.group.add(mesh);
            return { mesh, side, len: barLen };
        });

        this.gate = {
            x: gx, ground, wallZ, doorZ, backZ,
            penZ: wallZ - GATE.penDepth,    // the stockade: the pens are behind it, out of sight from the road
            half, height, barY,
            frontZ: wallZ + 2.2,            // the outer face of the towers
            reach: GATE.reach,
            leaves, bars,
        };
    }

    // -----------------------------------------------------------------------
    // Hero select: the broken gate of Ziklag at dusk
    // -----------------------------------------------------------------------
    build_showcase() {
        const seed = this.seed;
        this.heightFn = (x, z) => {
            const flat = Math.max(smooth(-5.5, -11, z), smooth(6, 10, z), smooth(9, 14, Math.abs(x)) * smooth(-2, -6, z));
            let h = (fbm(x * 0.07, z * 0.07, seed, 3) - 0.5) * 1.3 * flat;
            h += smooth(-34, -110, z) * (5 + ridged(x * 0.013, z * 0.02, seed + 5, 4) * 14);
            return h;
        };
        this.terrainMaterial.dispose();
        this.terrainMaterial = this.makeTerrainMaterial({ ...this.env.ground, laneInner: 5.5, laneOuter: 9, laneZ: 0.5, laneWobble: 3 });
        this.buildTerrain(this.x0, this.x1, (x, y, z) => 0.75 + 0.35 * fbm(x * 0.09, z * 0.09, seed + 3, 2));
        this.stdMaterials('large_sandstone_blocks', 0xbcae9c);
        const soot = this.sootTint(0.7);
        const rng = this.rng;
        this.shadowCenterZ = -2;

        // Gate: two massive pylons, broken arch springers, flanking curtain walls.
        const gz = -5.4;
        for (const side of [-1, 1]) {
            const gx = side * 5.6;
            this.tower('stone', gx + side * 1.4, gz, 4.4, side < 0 ? 8.4 : 6.2, { tint: soot });
            this.ruinWall('stone', gx + side * 12.5, gz - 0.2, 18, 6.2, 0, { thick: 1.5, broken: 0.75, tint: soot, windows: 3 });
            // Arch springer leaning in over the roadway
            this.block('stone', side * 3.2, gz, 1.5, 1.0, 1.4, 0, { roll: side * 0.5, lift: 5.0, tint: soot });
            this.block('stone', side * 2.2, gz, 1.2, 0.9, 1.4, 0, { roll: side * 0.95, lift: 5.9, tint: soot });
            this.pillar('stone', side * 3.4, gz + 1.6, 3.6, 0.45, { broken: side > 0, tint: soot });
            this.brazier(side * 6.3, -1.4, { scale: 1.2, light: 70 });
            this.rubble(side * 7.5, gz + 2.2, 12, 4, 0x8a8078, 1.3);
        }
        // Fallen keystone and gate timbers
        this.block('stone', 0.6, gz + 0.4, 1.6, 0.9, 1.2, 0.5, { roll: 0.2, tint: soot });
        this.block('char', -1.6, gz - 0.4, 0.3, 0.3, 4.6, 1.2, { pitch: 0.2, lift: 0.3, tile: 1.4 });
        this.block('char', 1.9, gz - 1.0, 0.3, 0.3, 3.8, -0.7, { pitch: 0.5, lift: 0.9, tile: 1.4 });
        // The burned city beyond the gate
        for (const [zRow, count, hMin, hMax] of [[-14, 12, 4, 8], [-25, 14, 5, 11], [-40, 14, 6, 13]]) {
            for (let i = 0; i < count; i++) {
                const px = lerp(-56, 56, (i + rng() * 0.8) / count);
                const pz = zRow - rng() * 6;
                const len = 5 + rng() * 9;
                const h = lerp(hMin, hMax, rng());
                if (rng() < 0.75) this.ruinWall('stone', px, pz, len, h, (rng() - 0.5) * 0.5, { broken: 0.7, doors: rng() < 0.5 ? 1 : 0, windows: 2, thick: 0.9, tint: soot });
                else this.tower('stone', px, pz, 3.4 + rng() * 1.6, h * 1.15, { tint: soot });
                if (rng() < 0.45) this.addSmokeColumn(px, this.heightFn(px, pz) + h * 0.5, pz - 1, 3 + rng() * 3, 5, 1.2);
                if (rng() < 0.3) this.addFire(px + 1, this.heightFn(px, pz) + 0.2, pz + 0.8, 1.8 + rng(), { light: 0, smoke: false });
            }
        }
        this.scatter(40, -40, 40, 5.5, 9, (px, pz, y) => {
            const s = 0.3 + rng() * 0.5;
            this.addModel('namaqualand_boulders_01', px, y - 0.03, pz, rng() * 6.28, s, { color: 0x7a706a, shadow: false });
        });
        this.grassField(700, () => {
            const px = lerp(-30, 30, rng());
            const pz = lerp(-5.5, -20, rng());
            return fbm(px * 0.15, pz * 0.15, seed + 77, 2) > 0.5 ? [px, pz] : null;
        }, { height: 0.34, colorA: 0x4a3c2c, colorB: 0x8a744c, amp: 0.05, blades: 5 });
    }

    // -----------------------------------------------------------------------
    // The night vigil (between chapters)
    // -----------------------------------------------------------------------
    build_vigil() {
        const seed = this.seed;
        const rng = this.rng;
        const kneel = V3(-1.25, 0, 0.25);
        const fire = V3(0.45, 0, -0.35);
        // Level ground at the camp and low swells out to the painted hills (see vigilCamp.js).
        this.heightFn = (x, z) => {
            const out = smooth(6.5, 20, Math.hypot(x, z * 1.1));
            return (fbm(x * 0.06, z * 0.06, seed, 3) - 0.56) * 1.5 * out;
        };
        this.terrainMaterial.dispose();
        this.terrainMaterial = this.makeTerrainMaterial({ ...this.env.ground, laneInner: 4.5, laneOuter: 9, laneZ: 0, laneWobble: 3 });
        this.buildTerrain(this.x0, this.x1, (x, y, z) => 0.8 + 0.3 * fbm(x * 0.09, z * 0.09, seed + 3, 2));
        this.stdMaterials('large_sandstone_blocks', 0xa89c8c, { woodColor: 0x7a6a5a });
        this.shadowCenterZ = -1;

        // The fire the warrior kneels before and the tents of the camp, then a log to sit on and the night's supplies.
        const camp = new VigilCamp(this, BUILDING_KIT, fire);
        this.addModel('dead_tree_trunk', fire.x + 1.85, this.heightFn(fire.x + 1.85, -1.75) + 0.02, -1.75, 0.5, 1.15, { color: 0x8a7a6a, detail: true });
        this.addModel('wooden_crate_02', 3.5, this.heightFn(3.5, -6.6), -6.6, 0.7, 1.2);

        // Thorn trees and scrub out in the dark.
        for (const [px, pz, s, tall] of [[10.5, -17, 3.1, false], [-25, -27, 3.4, true], [19.5, -24, 2.8, true]]) {
            this.addModel(tall ? 'quiver_tree_01' : 'quiver_tree_02', px, this.heightFn(px, pz) - 0.06, pz, rng() * 6.28, s, { color: 0x9aa890 });
        }
        this.scatter(46, -34, 34, -5, -46, (px, pz, y) => {
            if (camp.covers(px, pz, 0.8)) return;
            const k = rng();
            if (k < 0.62) this.addModel('wild_rooibos_bush', px, y - 0.04, pz, rng() * 6.28, 0.8 + rng() * 0.9, { color: 0x8a8c74, shadow: false });
            else this.addModel(k < 0.85 ? 'namaqualand_boulders_01' : 'namaqualand_boulder_05', px, y - 0.05, pz, rng() * 6.28, 0.45 + rng() * 0.6, { color: 0x8a8690 });
        });
        // A few stones at the edges of the frame, clear of the camera.
        for (const side of [-1, 1]) {
            for (let i = 0; i < 3; i++) {
                const px = side * (4.6 + rng() * 3.2);
                const pz = -1.8 + rng() * 3.4;
                this.addModel('namaqualand_rocks_01', px, this.heightFn(px, pz) - 0.03, pz, rng() * 6.28, 0.45 + rng() * 0.4, { color: 0x8a8690, shadow: false });
            }
        }
        this.grassField(1500, () => {
            const px = lerp(-24, 24, rng());
            const pz = lerp(-5.5, -27, rng());
            return fbm(px * 0.15, pz * 0.15, seed + 61, 2) > 0.5 && !camp.covers(px, pz, 0.1) ? [px, pz] : null;
        }, { height: 0.27, colorA: 0x4a4636, colorB: 0x7c7652, amp: 0.05, blades: 7, width: 0.011 });
        return { kneel, fire, camp };
    }

    // -----------------------------------------------------------------------
    // Traps
    // -----------------------------------------------------------------------
    addGroundSpikeTrap(x, z, phaseOffset = 0) {
        const root = new THREE.Group();
        root.position.set(x, 0, z);
        const baseMat = new THREE.MeshStandardMaterial({ color: 0x1e1c22, roughness: 0.7, metalness: 0.7 });
        const base = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.06, 1.25), baseMat);
        base.position.y = 0.012;
        base.receiveShadow = true;
        root.add(base);
        const warnMat = new THREE.MeshBasicMaterial({ color: 0xff3018, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false, fog: false });
        const warn = new THREE.Mesh(new THREE.RingGeometry(0.66, 0.92, 4), warnMat);
        warn.rotation.x = -Math.PI / 2;
        warn.rotation.z = Math.PI / 4;
        warn.scale.set(1.22, 0.9, 1);
        warn.position.y = 0.052;
        root.add(warn);
        const steel = new THREE.MeshStandardMaterial({ color: 0xc8d2de, roughness: 0.24, metalness: 0.95 });
        const cone = new THREE.ConeGeometry(0.085, 0.92, 6);
        const spikes = new THREE.InstancedMesh(cone, steel, 9);
        let i = 0;
        for (let gx = -1; gx <= 1; gx++) {
            for (let gz = -1; gz <= 1; gz++) spikes.setMatrixAt(i++, trs(gx * 0.46, 0.46, gz * 0.34));
        }
        spikes.castShadow = true;
        const spikeGroup = new THREE.Group();
        spikeGroup.add(spikes);
        spikeGroup.position.y = -0.95;
        root.add(spikeGroup);
        this.group.add(root);
        this.disposables.push(baseMat, warnMat, steel, cone, base.geometry, warn.geometry);
        this.spikeTraps.push({
            x, z, halfW: 0.88, halfD: 0.64, spikeGroup, warnMat, phaseOffset,
            state: 'DOWN', eruptedThisCycle: false, hitCooldowns: new WeakMap(),
        });
    }

    // -----------------------------------------------------------------------
    // Quality
    // -----------------------------------------------------------------------
    applyFoliageDensity() {
        const d = this.q.foliage ?? 1;
        for (const f of this.foliageMeshes) {
            const k = Math.max(f.min ?? 0.3, d);
            f.mesh.count = Math.max(1, Math.round(f.full * Math.min(1, k)));
        }
    }

    applyQuality(q) {
        if (!q) return;
        this.q = q;
        const size = q.shadowSize || 2048;
        if (this.sunLight.shadow.mapSize.x !== size) {
            this.sunLight.shadow.mapSize.set(size, size);
            if (this.sunLight.shadow.map) {
                this.sunLight.shadow.map.dispose();
                this.sunLight.shadow.map = null;
            }
        }
        const aniso = q.anisotropy || 4;
        for (const set of Object.values(this.tex)) {
            for (const t of [set.map, set.nor, set.arm]) {
                if (t && t.anisotropy !== aniso) {
                    t.anisotropy = aniso;
                    t.needsUpdate = true;
                }
            }
        }
        for (const mesh of this.smallCasters) mesh.castShadow = q.smallShadows !== false;
        this.applyFoliageDensity();
    }

    // -----------------------------------------------------------------------
    // Per-frame
    // -----------------------------------------------------------------------
    setBossMood(enabled) {
        this.moodTarget = enabled ? 1 : 0;
    }

    spawnLightningBolt(camX) {
        const rng = Math.random;
        const pts = [];
        const bx = camX + (rng() - 0.5) * 70;
        const bz = -70 - rng() * 30;
        let px = bx;
        let py = 34;
        const fork = [];
        while (py > 2) {
            pts.push(px, py);
            px += (rng() - 0.5) * 3.4;
            py -= 1.8 + rng() * 2.2;
            if (rng() < 0.18 && fork.length === 0 && py < 26) fork.push(px, py);
        }
        pts.push(px, py);
        const strips = [pts];
        if (fork.length) {
            const f = [fork[0], fork[1]];
            let fx = fork[0];
            let fy = fork[1];
            for (let i = 0; i < 5; i++) {
                fx += (rng() < 0.5 ? -1 : 1) * (1 + rng() * 2.5);
                fy -= 1.5 + rng() * 2;
                f.push(fx, fy);
            }
            strips.push(f);
        }
        const pos = [];
        const idx = [];
        for (let s = 0; s < strips.length; s++) {
            const st = strips[s];
            const w = s === 0 ? 0.32 : 0.16;
            const base = pos.length / 3;
            for (let i = 0; i < st.length / 2; i++) {
                pos.push(st[i * 2] - w, st[i * 2 + 1], bz, st[i * 2] + w, st[i * 2 + 1], bz);
                if (i > 0) {
                    const a = base + (i - 1) * 2;
                    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
                }
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setIndex(idx);
        const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 6.5, 9), transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        this.group.add(mesh);
        this.lightningBolts.push({ mesh, geo, mat, life: 0.26, maxLife: 0.26 });
    }

    updateLights(dt, camX) {
        // Each fire fades with distance from the camera, so a light is already
        // dark by the time it is handed to another fire.
        const sources = this.fireSources;
        for (const s of sources) {
            const d = Math.abs(s.x - camX);
            s.w = Math.max(0, Math.min(1, (26 - d) / 7));
            s.score = d + Math.abs(s.z) * 0.4;
        }
        const wanted = sources.filter((s) => s.w > 0).sort((a, b) => a.score - b.score).slice(0, POOL_LIGHTS);
        for (const slot of this.poolLights) {
            if (slot.source && !wanted.includes(slot.source)) slot.source = null;
        }
        for (const s of wanted) {
            if (this.poolLights.some((slot) => slot.source === s)) continue;
            const free = this.poolLights.find((slot) => !slot.source);
            if (free) {
                free.source = s;
                free.fade = 0;
            }
        }
        const fireColor = this._tmpColor.setHex(this.env ? this.env.fire.color : 0xff8c28);
        for (const slot of this.poolLights) {
            const s = slot.source;
            if (!s) {
                slot.light.intensity = 0;
                continue;
            }
            slot.fade = Math.min(1, slot.fade + dt * 3);
            const flicker = 0.82 + 0.14 * Math.sin(this.time * 13 + s.phase) + 0.08 * Math.sin(this.time * 29 + s.phase * 1.7);
            slot.light.position.set(s.x, s.y, s.z);
            // A source may carry its own colour (grave-lights); those glow steadily instead of flickering.
            if (s.color != null) slot.light.color.setHex(s.color);
            else slot.light.color.copy(fireColor);
            slot.light.intensity = s.intensity * s.w * slot.fade * (s.color != null ? 0.9 + 0.1 * Math.sin(this.time * 1.7 + s.phase) : flicker);
        }
    }

    update(dt, camX, callbacks = {}) {
        if (!this.env) return;
        this.time += dt;
        this.lastCamX = camX;
        const t = this.time;
        this.windUniforms.uWindTime.value = t;
        this.waterUniforms.uWaterTime.value = t;
        for (const m of this.particleSystems) m.uniforms.uTime.value = t;
        if (this.shaftMaterial) this.shaftMaterial.opacity = 0.82 + 0.18 * Math.sin(t * 0.47) * Math.sin(t * 0.19 + 1.1);
        if (this.rain) {
            this.rain.uniforms.uTime.value = t;
            this.rain.uniforms.uCamX.value = camX;
        }

        // Shadow frustum follows the camera, snapped to whole shadow texels so
        // shadow edges do not crawl as the view scrolls.
        const sun = this.sunLight;
        const texel = (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x;
        const target = this._tmpV.set(camX, 0, this.shadowCenterZ);
        const r = target.dot(this._sunBasis.right);
        const u = target.dot(this._sunBasis.up);
        target.addScaledVector(this._sunBasis.right, Math.round(r / texel) * texel - r);
        target.addScaledVector(this._sunBasis.up, Math.round(u / texel) * texel - u);
        sun.target.position.copy(target);
        sun.position.copy(target).addScaledVector(this.sunDir, 75);
        sun.target.updateMatrixWorld();
        this.fillLight.target.position.set(camX, 1, 0);
        this.fillLight.position.set(camX, 1, 0).addScaledVector(this.env.fillDir, 30);
        this.fillLight.target.updateMatrixWorld();

        this.updateLights(dt, camX);

        // Storm
        if (this.env.storm) {
            this.lightningTimer -= dt;
            if (this.lightningTimer <= 0 && dt > 0) {
                this.lightningTimer = 3.2 + Math.random() * 4.5;
                this.lightningFlash = 1;
                this.spawnLightningBolt(camX);
                if (Math.random() < 0.4) this.spawnLightningBolt(camX);
                this.pipeline.addFlash(0.32);
                if (callbacks.onLightning) callbacks.onLightning();
            }
        }
        if (this.lightningFlash > 0) this.lightningFlash = Math.max(0, this.lightningFlash - dt * 3.4);
        for (let i = this.lightningBolts.length - 1; i >= 0; i--) {
            const b = this.lightningBolts[i];
            b.life -= dt;
            if (b.life <= 0) {
                this.group.remove(b.mesh);
                b.geo.dispose();
                b.mat.dispose();
                this.lightningBolts.splice(i, 1);
            } else {
                const k = b.life / b.maxLife;
                b.mat.opacity = k * (0.6 + 0.4 * Math.sin(t * 90));
            }
        }
        this.sky.update(dt, this.lightningFlash);

        // Boss mood: redder, heavier light and a tighter frame
        this.mood += (this.moodTarget - this.mood) * Math.min(1, dt * 1.4);
        const m = this.mood;
        const b = this.base;
        const flash = this.lightningFlash;
        const look = this.pipeline.look;
        sun.color.copy(b.sunColor).lerp(this._tmpColor.setHex(0xff5a34), m * 0.55);
        if (flash > 0.02) sun.color.lerp(this._tmpColor.setHex(0xd8e8ff), Math.min(1, flash));
        sun.intensity = b.sunIntensity * (1 - 0.12 * m) + flash * 5;
        this.hemiLight.intensity = b.hemiIntensity * (1 - 0.25 * m) + flash * 1.2;
        this.scene.fog.color.copy(b.fogColor).lerp(this._tmpColor.setHex(0x3a1410), m * 0.45);
        this.scene.fog.density = b.fogDensity * (1 + 0.25 * m);
        look.exposure = b.exposure * (1 - 0.06 * m);
        look.saturation = b.saturation + 0.08 * m;
        look.contrast = b.contrast + 0.05 * m;
        look.vignette = b.vignette + 0.16 * m;
        look.shadowTint.copy(b.shadowTint).lerp(this._tmpColor.setRGB(1.0, 0.86, 0.9), m * 0.6);

        // Spike traps: DOWN 2.3 s -> WARN 0.85 s -> UP 1.15 s
        const CYCLE = 4.3;
        for (const trap of this.spikeTraps) {
            const localT = (t + trap.phaseOffset) % CYCLE;
            if (localT < 2.3) {
                trap.state = 'DOWN';
                trap.eruptedThisCycle = false;
                trap.spikeGroup.position.y += (-0.95 - trap.spikeGroup.position.y) * Math.min(1, dt * 12);
                trap.warnMat.opacity = 0.16;
                trap.warnMat.color.setHex(0x8a2818);
            } else if (localT < 3.15) {
                trap.state = 'WARN';
                const pulse = 0.5 + 0.5 * Math.sin(t * 32);
                trap.spikeGroup.position.y = -0.82 + pulse * 0.06;
                trap.warnMat.opacity = 0.45 + pulse * 0.52;
                trap.warnMat.color.setHex(0xff5218);
            } else {
                trap.state = 'UP';
                trap.spikeGroup.position.y += (0.0 - trap.spikeGroup.position.y) * Math.min(1, dt * 26);
                trap.warnMat.opacity = 0.9;
                trap.warnMat.color.setHex(0xff1c1c);
                if (!trap.eruptedThisCycle) {
                    trap.eruptedThisCycle = true;
                    if (Math.abs(trap.x - camX) < 13.5 && callbacks.onSpikeErupt) callbacks.onSpikeErupt(trap);
                }
            }
        }
    }
}
