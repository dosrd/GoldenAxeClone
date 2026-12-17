import * as THREE from 'three';
import { CLOTHS, JAR, weave, longTent, bellTent } from './village.js';

/**
 * The camp of the night vigil (see interlude.js): a painted night behind it, the fire the warrior
 * kneels at, and the tents of David's men with a lamp burning in some of them.
 *
 * The sky, the moon and the far hills are one painting (assets/vigil/night.webp) on the inside of a
 * wide drum round the camp. Its horizon is at the height of the camera's eye, so the real ground
 * runs out to it and meets the painted desert. Where the painting ends it fades into the sky dome.
 */

const { PI, sin, cos, max, min, hypot } = Math;
const TAU = PI * 2;

/** The painting: how much of the circle round the camp it covers, and where its horizon is (0 bottom, 1 top). */
const PAINTING = { file: 'assets/vigil/night.webp', radius: 88, arc: 1.5, aspect: 3072 / 992, horizon: 1 - 1118 / 1240 };
const EYE = 1.3;

const TENTS = [
    { kind: 'long', x: -6.1, z: -6.9, w: 6.0, d: 3.8, h: 2.75, yaw: 0.42, cloth: 'goat', curtain: -1, lamp: 1 },
    { kind: 'bell', x: 5.4, z: -9.6, r: 2.1, h: 3.3, yaw: -0.5, cloth: 'linen', lamp: 0.55 },
    { kind: 'bell', x: -1.2, z: -17.5, r: 2.2, h: 3.4, yaw: 0.3, cloth: 'ochre', lamp: 0.8 },
    { kind: 'bell', x: -12.6, z: -15.5, r: 2.3, h: 3.5, yaw: 0.7, cloth: 'linen', lamp: 0 },
    { kind: 'long', x: 13.8, z: -15.2, w: 6.2, d: 3.8, h: 2.6, yaw: -0.5, cloth: 'goat', curtain: 1, lamp: 0.7 },
    { kind: 'bell', x: 7.4, z: -22.5, r: 2.2, h: 3.4, yaw: -0.2, cloth: 'madder', lamp: 0.5 },
    { kind: 'bell', x: -19.5, z: -22, r: 2.3, h: 3.5, yaw: 0.5, cloth: 'ochre', lamp: 0.7 },
];

const NOISE = /* glsl */ `
float hash( vec2 p ) {
    vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
    p3 += dot( p3, p3.yzx + 33.33 );
    return fract( ( p3.x + p3.y ) * p3.z );
}
float noise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    vec2 u = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( hash( i ), hash( i + vec2( 1.0, 0.0 ) ), u.x ), mix( hash( i + vec2( 0.0, 1.0 ) ), hash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
float fbm( vec2 p ) {
    return 0.5 * noise( p ) + 0.28 * noise( p * 2.03 + 11.7 ) + 0.15 * noise( p * 4.1 + 31.1 ) + 0.07 * noise( p * 8.3 + 5.3 );
}`;

// ---- The painted night -----------------------------------------------------
const NIGHT_VERT = /* glsl */ `
varying vec2 vUv;
varying float vEdge;
attribute float aEdge;
void main() {
    vUv = uv;
    vEdge = aEdge;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;
const NIGHT_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uTime;
uniform float uGain;
varying vec2 vUv;
varying float vEdge;
${NOISE}
void main() {
    // Right of the painting it runs on mirrored. Left of it that would show: the clouds would close into an arch,
    // and the moon be seen twice. There the other end of the painting takes over, before the edge is reached:
    // the same hills' height, stars, and the far camp.
    vec3 c = texture2D( uMap, vec2( 1.0 - abs( 1.0 - vUv.x ), vUv.y ) ).rgb;
    c = mix( texture2D( uMap, vec2( 1.0 - abs( vUv.x ), vUv.y ) ).rgb, c, smoothstep( 0.0, 0.085, vUv.x ) );
    float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
    // Stars are the only bright points smaller than their surroundings: they shimmer, the moon and the clouds do not.
    float soft = dot( textureLod( uMap, vUv, 5.0 ).rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
    float star = smoothstep( 0.03, 0.16, l - soft * 2.2 ) * step( 0.2, vUv.y ) * step( 0.0, vUv.x );
    float shimmer = 0.75 + 0.75 * noise( floor( vUv * vec2( 900.0, 290.0 ) ) * 3.7 + uTime * 1.7 );
    c *= mix( 1.0, shimmer, star );
    // The painting was made for a lighter screen than the game's film look gives it.
    c = pow( c, vec3( 0.94 ) ) * uGain;
    c += c * smoothstep( 0.42, 0.9, l ) * 0.5;
    gl_FragColor = vec4( c, vEdge );
}`;

// ---- The fire --------------------------------------------------------------
// One upright card that always faces the eye, with all the tongues of the fire drawn on it.
const FLAME_VERT = /* glsl */ `
uniform vec2 uSize;
uniform float uFlare;
varying vec2 vUv;
void main() {
    vUv = uv;
    vec3 base = modelMatrix[ 3 ].xyz;
    vec2 toEye = normalize( cameraPosition.xz - base.xz );
    vec3 right = vec3( toEye.y, 0.0, -toEye.x );
    vec3 p = base + right * position.x * uSize.x * ( 1.0 + 0.12 * uFlare ) + vec3( 0.0, position.y * uSize.y * ( 1.0 + 0.42 * uFlare ), 0.0 );
    gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
}`;
const FLAME_FRAG = /* glsl */ `
uniform float uTime;
uniform float uSeed;
uniform float uGain;
uniform float uFlare;
varying vec2 vUv;
${NOISE}
void main() {
    float y = vUv.y;
    float x = ( vUv.x - 0.5 ) * 2.0;
    float t = uTime * ( 1.0 + 0.25 * uFlare );

    // The whole body leans and wanders, more the higher it is; small eddies run up its sides.
    float sway = fbm( vec2( uSeed, y * 1.1 - t * 0.9 ) ) - 0.5;
    float eddy = fbm( vec2( x * 2.4 + uSeed * 3.0, y * 2.6 - t * 1.9 ) ) - 0.5;
    x += sway * 0.95 * y + eddy * ( 0.16 + 0.75 * y );

    // Five tongues side by side, each with its own height that rises and falls.
    float heat = 0.0;
    for ( int i = 0; i < 5; i++ ) {
        float f = float( i );
        float at = ( f - 2.0 ) * 0.21 + 0.07 * sin( t * 1.3 + f * 2.1 + uSeed );
        float mid = 1.0 - abs( f - 2.0 ) * 0.23;
        float tall = mid * ( 0.50 + 0.46 * noise( vec2( f * 7.3 + uSeed, t * 1.55 ) ) );
        float h = clamp( y / tall, 0.0, 1.0 );
        float wide = 0.27 * pow( 1.0 - h, 0.72 ) * ( 0.55 + 0.45 * smoothstep( 0.0, 0.22, h ) );
        float d = 1.0 - abs( x - at * ( 1.0 - 0.45 * y ) ) / max( wide, 0.002 );
        heat = max( heat, clamp( d, 0.0, 1.0 ) * ( 1.0 - 0.35 * h ) );
    }
    // Torn from below: holes and licks stretched along the way it climbs.
    float tear = fbm( vec2( x * 5.2 + uSeed, y * 2.1 - t * 2.7 ) );
    heat -= tear * ( 0.16 + 0.82 * y );
    heat += 0.20 * ( 1.0 - y );
    heat *= smoothstep( 0.0, 0.07, y ) * smoothstep( 1.0, 0.8, abs( vUv.x - 0.5 ) * 2.0 );
    heat = clamp( heat, 0.0, 1.0 );

    float body = smoothstep( 0.02, 0.2, heat );
    vec3 c = mix( vec3( 0.75, 0.06, 0.006 ), vec3( 1.0, 0.2, 0.016 ), smoothstep( 0.03, 0.26, heat ) );
    c = mix( c, vec3( 1.0, 0.34, 0.035 ), smoothstep( 0.22, 0.56, heat ) );
    c = mix( c, vec3( 1.0, 0.55, 0.13 ), smoothstep( 0.55, 0.95, heat ) );
    gl_FragColor = vec4( c * body * ( 0.4 + 1.1 * heat ) * uGain * ( 1.0 + 0.2 * uFlare ), 1.0 );
}`;

// Sparks: short bright streaks that climb, waver and go out. `aOnce` ones wait for the fire to be stirred.
const SPARK_VERT = /* glsl */ `
attribute vec4 aSeed;
attribute float aOnce;
uniform float uTime;
uniform float uStir; // when the fire was last stirred
varying vec2 vUv;
varying float vLife;
void main() {
    vUv = uv;
    float span = mix( 2.2, 4.6, aSeed.x );
    float age = aOnce > 0.5 ? ( uTime - uStir - aSeed.y * 0.35 ) / ( span * 0.62 ) : fract( uTime / span + aSeed.y );
    vLife = age > 0.0 && age < 1.0 ? age : -1.0;
    float a = clamp( age, 0.0, 1.0 );
    float far = aOnce > 0.5 ? 1.9 : 1.0;
    vec3 base = modelMatrix[ 3 ].xyz;
    vec3 p = base;
    float turn = aSeed.z * 6.283;
    float climb = ( 0.25 + 2.6 * pow( a, 0.8 ) * ( 0.6 + aSeed.w ) ) * mix( 1.0, 1.25, aOnce );
    p.y += climb;
    p.x += cos( turn ) * ( 0.12 + 0.5 * a * far ) + sin( uTime * 1.9 + turn * 3.0 + a * 7.0 ) * 0.16 * a + 0.35 * a * a;
    p.z += sin( turn ) * ( 0.10 + 0.4 * a * far ) + cos( uTime * 1.6 + turn * 5.0 + a * 6.0 ) * 0.12 * a;
    vec4 mv = viewMatrix * vec4( p, 1.0 );
    float lean = cos( uTime * 1.9 + turn * 3.0 + a * 7.0 ) * 0.5;
    vec2 along = normalize( vec2( lean, 1.0 ) );
    vec2 size = vec2( 0.0055, 0.017 * ( 1.0 - 0.6 * a ) + 0.006 ) * ( 0.7 + 0.7 * aSeed.w );
    mv.xy += vec2( along.y, -along.x ) * position.x * 2.0 * size.x + along * position.y * 2.0 * size.y;
    gl_Position = vLife < 0.0 ? vec4( 2.0, 2.0, 2.0, 1.0 ) : projectionMatrix * mv;
}`;
const SPARK_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vLife;
void main() {
    float d = length( vUv - 0.5 ) * 2.0;
    vec3 c = mix( vec3( 1.0, 0.62, 0.22 ), vec3( 1.0, 0.22, 0.03 ), smoothstep( 0.1, 0.8, vLife ) );
    float k = smoothstep( 1.0, 0.1, d ) * smoothstep( 0.0, 0.06, vLife ) * ( 1.0 - smoothstep( 0.55, 1.0, vLife ) );
    gl_FragColor = vec4( c * k * 7.0, 1.0 );
}`;

// Coals: a black crust that breathes light through its cracks.
const COAL_VERT = /* glsl */ `
varying vec3 vP;
varying vec3 vN;
void main() {
    vP = position;
    vN = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;
const COAL_FRAG = /* glsl */ `
uniform float uTime;
uniform float uFlare;
varying vec3 vP;
varying vec3 vN;
${NOISE}
void main() {
    float n = fbm( vP.xz * 11.0 + vP.y * 6.0 );
    float crack = 1.0 - smoothstep( 0.0, 0.085, abs( n - 0.5 ) );
    float breath = 0.45 + 0.75 * noise( vP.xz * 4.0 + vec2( uTime * 0.55, -uTime * 0.4 ) );
    float middle = 1.0 - smoothstep( 0.12, 0.42, length( vP.xz ) );
    float glow = ( 0.22 + 1.1 * crack ) * breath * ( 0.25 + middle ) * ( 1.0 + uFlare );
    vec3 c = vec3( 0.012, 0.009, 0.008 ) + mix( vec3( 1.0, 0.13, 0.015 ), vec3( 1.0, 0.45, 0.09 ), clamp( glow, 0.0, 1.0 ) ) * glow * 1.1;
    gl_FragColor = vec4( c, 1.0 );
}`;

export class VigilCamp {
    /**
     * Called by StageWorld3D.build_vigil, once the ground is made and before finishBuild.
     * @param {StageWorld3D} world
     * @param {object} kit the world's own building functions
     * @param {THREE.Vector3} fire where the fire burns
     */
    constructor(world, kit, fire) {
        this.world = world;
        this.kit = { ...kit, clamp01: (v) => max(0, min(1, v)) };
        this.time = { value: 0 };
        this.flare = { value: 0 };
        this.stir = { value: -100 };
        this.gone = false;
        world.disposables.push({ dispose: () => { this.gone = true; } });

        /** Resolves when the painting is there, or is known not to be coming. */
        this.ready = this.paintNight();
        this.buildFire(fire);
        TENTS.forEach((def, i) => this.raise(def, i));
        this.supplies();
    }

    update(dt) {
        this.time.value += dt;
        this.flare.value *= Math.exp(-dt * 1.9);
        if (this.source) this.source.intensity = this.sourceBase * (1 + 0.5 * this.flare.value);
    }

    /** The fire leaps and throws up sparks. */
    stirFire() {
        this.flare.value = 1;
        this.stir.value = this.time.value;
    }

    keep(...things) {
        this.world.disposables.push(...things);
    }

    // ---- The painted night -------------------------------------------------
    paintNight() {
        const { radius, arc, aspect, horizon } = PAINTING;
        const wide = radius * arc;
        const high = wide / aspect;
        // Past its two ends the painting runs on for a little (see the shader), then fades into the sky dome.
        const from = -0.42;
        const to = 1.3;
        const COLS = 72;
        const ROWS = [0, 0.5, 0.84, 1];
        const pos = [];
        const uv = [];
        const edge = [];
        const idx = [];
        for (let i = 0; i <= COLS; i++) {
            const u = from + (to - from) * (i / COLS);
            const a = (u - 0.5) * arc;
            const side = min(1, (u - from) / 0.12, (to - u) / 0.12);
            ROWS.forEach((v) => {
                pos.push(sin(a) * radius, EYE + (v - horizon) * high, -cos(a) * radius);
                uv.push(u, v);
                edge.push(v === 1 ? 0 : max(0, side));
            });
        }
        const n = ROWS.length;
        for (let i = 0; i < COLS; i++) {
            for (let j = 0; j < n - 1; j++) {
                const a = i * n + j;
                idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setAttribute('aEdge', new THREE.Float32BufferAttribute(edge, 1));
        geo.setIndex(idx);
        const mat = new THREE.ShaderMaterial({
            vertexShader: NIGHT_VERT, fragmentShader: NIGHT_FRAG,
            uniforms: { uMap: { value: null }, uTime: this.time, uGain: { value: 0.95 } },
            transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        mesh.renderOrder = -1;
        mesh.visible = false;
        this.world.group.add(mesh);
        this.keep(geo, mat);
        // Without the painting the sky dome is still there, with a moon of its own.
        return new THREE.TextureLoader().loadAsync(PAINTING.file).then((tex) => {
            if (this.gone) {
                tex.dispose();
                return;
            }
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = 4;
            this.keep(tex);
            mat.uniforms.uMap.value = tex;
            mesh.visible = true;
            // Over the top of the painting the dome carries on in its colours, without its own moon and clouds.
            const dome = this.world.sky.uniforms;
            dome.uZenith.value.setHex(0x060d19);
            dome.uHorizon.value.setHex(0x0b1729);
            for (const k of ['uMoon', 'uCloudCover', 'uSunGlow', 'uHorizonGlow']) dome[k].value = 0;
        }, () => { console.warn('The painted night sky could not be loaded.'); });
    }

    // ---- The fire ----------------------------------------------------------
    buildFire({ x, z }) {
        const { world: w } = this;
        const { prep, trs, fbm, mulberry32, V3 } = this.kit;
        const rnd = mulberry32(7411);
        const y = w.heightFn(x, z);
        w.mat('firewood', () => w.pbr('bark_brown_02', { color: [0.62, 0.48, 0.37], normalScale: 1.6 }));
        w.mat('cutwood', () => w.flat(0x8a6238, { roughness: 0.95 }));

        // A ring of field stones, blackened on the side toward the fire.
        const STONES = 12;
        for (let i = 0; i < STONES; i++) {
            const a = (i / STONES) * TAU + rnd() * 0.16;
            const r = 0.52 + rnd() * 0.05;
            const s = 0.2 + rnd() * 0.08;
            const px = x + cos(a) * r;
            const pz = z + sin(a) * r;
            w.addModel('namaqualand_boulder_05', px, w.heightFn(px, pz) - 0.03, pz, -a + PI / 2 + (rnd() - 0.5) * 0.5,
                [s * 0.95, s * (1.0 + rnd() * 0.5), s * 1.25], { color: rnd() < 0.5 ? 0x8d8274 : 0x756b61, detail: true });
        }

        // Split branches leaning together, and three thicker ones lying under them.
        const log = (a, b, r0, r1, seed) => {
            const d = b.clone().sub(a);
            const len = d.length();
            const geo = new THREE.CylinderGeometry(r1, r0, len, 11, 9, true);
            const p = geo.attributes.position;
            for (let i = 0; i < p.count; i++) {
                const py = p.getY(i);
                const t = py / len + 0.5;
                const ang = Math.atan2(p.getZ(i), p.getX(i));
                const bump = 1 + (fbm(cos(ang) * 1.6 + seed, t * 5 + sin(ang) * 1.6, seed, 3) - 0.5) * 0.55;
                const bow = sin(t * PI) * 0.035 * len;
                p.setXYZ(i, p.getX(i) * bump + bow * cos(seed), py, p.getZ(i) * bump + bow * sin(seed));
            }
            geo.computeVertexNormals();
            const uvs = geo.attributes.uv;
            for (let i = 0; i < uvs.count; i++) uvs.setXY(i, uvs.getX(i) * 0.55 + seed, uvs.getY(i) * len * 1.3);
            const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.clone().multiplyScalar(1 / len));
            const m = new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, V3(1, 1, 1));
            // Burnt black where the fire is, bark still on the ends that stick out of it.
            const char = (px, py, pz) => {
                const k = min(1, hypot(px - x, (py - y - 0.18) * 0.8, pz - z) / 0.46);
                const g = 0.05 + 0.95 * k * k * k;
                return [g, g * (0.86 + 0.14 * k), g * (0.8 + 0.2 * k)];
            };
            w.addStatic('firewood', prep(geo, m, 0, char), x);
            const cut = new THREE.CircleGeometry(r0 * 0.96, 11);
            const face = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), d.clone().multiplyScalar(-1 / len));
            w.addStatic('cutwood', prep(cut, new THREE.Matrix4().compose(a, face, V3(1, 1, 1)), 0, (px, py, pz) => 0.35 + 0.65 * min(1, hypot(px - x, pz - z) / 0.7)), x);
        };
        const LEAN = 6;
        for (let i = 0; i < LEAN; i++) {
            const a = (i / LEAN) * TAU + 0.35 + (rnd() - 0.5) * 0.35;
            const foot = V3(x + cos(a) * (0.36 + rnd() * 0.06), y + 0.03, z + sin(a) * (0.36 + rnd() * 0.06));
            const over = a + PI + (rnd() - 0.5) * 0.9;
            const top = V3(x + cos(over) * (0.05 + rnd() * 0.05), y + 0.56 + rnd() * 0.16, z + sin(over) * (0.05 + rnd() * 0.05));
            log(foot, top, 0.042 + rnd() * 0.014, 0.026 + rnd() * 0.01, i * 3.7 + 1);
        }
        for (const [a, len, off] of [[0.28, 0.98, -0.1], [2.5, 0.92, 0.12], [1.35, 0.86, 0.02]]) {
            const dx = cos(a) * len * 0.5;
            const dz = sin(a) * len * 0.5;
            const ox = -sin(a) * off;
            const oz = cos(a) * off;
            log(V3(x - dx + ox, y + 0.075, z - dz + oz), V3(x + dx + ox, y + 0.1, z + dz + oz), 0.062, 0.05, a * 9);
        }

        // Coals heaped under the wood.
        const coals = new THREE.SphereGeometry(0.43, 40, 16, 0, TAU, 0, PI / 2);
        const cp = coals.attributes.position;
        for (let i = 0; i < cp.count; i++) {
            const px = cp.getX(i);
            const pz = cp.getZ(i);
            const lump = fbm(px * 9 + 3, pz * 9, 51, 3);
            cp.setXYZ(i, px, max(0, cp.getY(i) * 0.24 + (lump - 0.5) * 0.11), pz);
        }
        coals.computeVertexNormals();
        const coalMat = new THREE.ShaderMaterial({ vertexShader: COAL_VERT, fragmentShader: COAL_FRAG, uniforms: { uTime: this.time, uFlare: this.flare }, fog: false, toneMapped: false });
        const bed = new THREE.Mesh(coals, coalMat);
        bed.position.set(x, y, z);
        w.group.add(bed);
        this.keep(coals, coalMat);

        // Three cards of flame, one behind another, so the tongues pass in front of each other.
        const card = new THREE.PlaneGeometry(1, 1);
        card.translate(0, 0.5, 0);
        this.keep(card);
        for (const [dx, dz, sx, sy, gain, seed] of [[-0.05, -0.12, 1.0, 1.35, 0.8, 3.1], [0.06, 0.02, 0.92, 1.18, 0.95, 11.7], [-0.02, 0.15, 0.7, 0.8, 0.7, 23.9]]) {
            const mat = new THREE.ShaderMaterial({
                vertexShader: FLAME_VERT, fragmentShader: FLAME_FRAG,
                uniforms: { uTime: this.time, uFlare: this.flare, uSeed: { value: seed }, uGain: { value: gain }, uSize: { value: new THREE.Vector2(sx, sy) } },
                transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
            });
            const mesh = new THREE.Mesh(card, mat);
            mesh.position.set(x + dx, y + 0.06, z + dz);
            mesh.frustumCulled = false;
            mesh.renderOrder = 6;
            w.group.add(mesh);
            this.keep(mat);
        }

        const COUNT = 34;
        const BURST = 70;
        const quad = new THREE.PlaneGeometry(1, 1);
        const geo = new THREE.InstancedBufferGeometry();
        geo.index = quad.index;
        geo.setAttribute('position', quad.attributes.position);
        geo.setAttribute('uv', quad.attributes.uv);
        const seeds = new Float32Array((COUNT + BURST) * 4);
        for (let i = 0; i < seeds.length; i++) seeds[i] = rnd();
        geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
        geo.setAttribute('aOnce', new THREE.InstancedBufferAttribute(new Float32Array(COUNT + BURST).map((_, i) => (i < COUNT ? 0 : 1)), 1));
        geo.instanceCount = COUNT + BURST;
        const sparkMat = new THREE.ShaderMaterial({
            vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG, uniforms: { uTime: this.time, uStir: this.stir },
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
        });
        const sparks = new THREE.Mesh(geo, sparkMat);
        sparks.position.set(x, y + 0.2, z);
        sparks.frustumCulled = false;
        sparks.renderOrder = 7;
        w.group.add(sparks);
        this.keep(geo, sparkMat, quad);

        for (let i = 0; i < 4; i++) w.smokes.push(x, y + 0.75, z - 0.1, rnd(), 0.55 + rnd() * 0.3, 0.15 + rnd() * 0.08, 0.7);
        this.sourceBase = 31;
        this.source = { x, y: y + 0.72, z: z + 0.25, intensity: this.sourceBase, phase: 2.1, w: 0 };
        w.fireSources.push(this.source);
    }

    /** Water jars and a sack by the big tent. */
    supplies() {
        const { world: w } = this;
        const { prep, trs, fbm } = this.kit;
        w.mat('clay', () => w.flat(0xffffff, { roughness: 0.88 }));
        for (const [x, z, s, dye] of [[-3.05, -4.5, 1.0, [0.42, 0.17, 0.085]], [-2.72, -4.75, 0.78, [0.36, 0.21, 0.12]], [4.15, -7.2, 0.95, [0.42, 0.17, 0.085]]]) {
            const jar = new THREE.LatheGeometry(JAR.map(([r, y]) => new THREE.Vector2(r, y)), 24);
            const ground = w.heightFn(x, z) - 0.02;
            w.addStatic('clay', prep(jar, trs(x, ground, z, x * 3, s), 0, (px, py, pz) => {
                const band = Math.abs((py - ground) / s - 0.33) < 0.018 ? 0.45 : 1;
                const k = band * (0.75 + 0.5 * fbm(px * 14, py * 18 + pz * 14, 5, 2));
                return dye.map((c) => c * k);
            }), x);
        }
    }

    // ---- The tents ---------------------------------------------------------
    /** Whether (x, z) lies in a tent, or within `gap` metres of one. */
    covers(x, z, gap = 0) {
        return TENTS.some((t) => hypot(x - t.x, z - t.z) < (t.r ?? t.w * 0.55) + gap);
    }

    raise(def, i) {
        const { world: w, kit } = this;
        const shape = def.kind === 'long' ? longTent(kit, def, 17 + i * 7) : bellTent(kit, def, 17 + i * 7);
        this.cloths ||= {};
        if (!this.cloths[def.cloth]) {
            this.cloths[def.cloth] = weave(this.kit, CLOTHS[def.cloth], 500 + i);
            this.keep(this.cloths[def.cloth]);
        }
        const map = this.cloths[def.cloth];
        const root = new THREE.Group();
        root.position.set(def.x, w.heightFn(def.x, def.z), def.z);
        root.rotation.y = def.yaw;

        // A lamp inside shows through the cloth, warmest low down where it stands.
        const clothMat = new THREE.MeshStandardMaterial({ map, vertexColors: true, side: THREE.DoubleSide, roughness: 0.97, metalness: 0, envMapIntensity: 0.6 });
        if (def.lamp) {
            const lamp = { value: new THREE.Vector4(1.0, 0.4, 0.1, def.lamp * (def.kind === 'long' ? 2.6 : 1.5)) };
            const reach = { value: new THREE.Vector2(def.kind === 'long' ? def.w * 0.3 : def.r * 0.95, def.h) };
            clothMat.onBeforeCompile = (shader) => {
                shader.uniforms.uLamp = lamp;
                shader.uniforms.uReach = reach;
                shader.uniforms.uTime = this.time;
                shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTent;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvTent = position;');
                shader.fragmentShader = shader.fragmentShader
                    .replace('#include <common>', '#include <common>\nvarying vec3 vTent;\nuniform vec4 uLamp;\nuniform vec2 uReach;\nuniform float uTime;')
                    .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
float lampFar = length( vec3( vTent.x / uReach.x, ( vTent.y - 0.7 ) / ( uReach.y * 0.62 ), vTent.z / uReach.x ) );
float lampGlow = exp( - lampFar * lampFar * 0.85 ) * ( 0.93 + 0.07 * sin( uTime * 5.3 + uReach.y * 40.0 ) );
totalEmissiveRadiance += uLamp.rgb * diffuseColor.rgb * ( uLamp.a * lampGlow );`);
            };
            clothMat.customProgramCacheKey = () => 'vigil-tent-lamp';
        }
        const cloth = new THREE.Mesh(shape.cloth, clothMat);
        const poleGeo = kit.mergeGeometries(shape.poles, false);
        for (const g of shape.poles) g.dispose();
        const poles = new THREE.Mesh(poleGeo, w.pbr('weathered_planks', { color: [1.5, 1.2, 0.95] }));
        for (const m of [cloth, poles]) {
            m.castShadow = def.z > -20;
            m.receiveShadow = true;
            root.add(m);
        }
        const ropeGeo = kit.mergeGeometries(shape.ropes, false);
        for (const g of shape.ropes) g.dispose();
        const ropeMat = new THREE.MeshStandardMaterial({ color: 0x8a7858, roughness: 1, metalness: 0, vertexColors: true });
        root.add(new THREE.Mesh(ropeGeo, ropeMat));
        w.group.add(root);
        this.keep(shape.cloth, clothMat, poleGeo, ropeGeo, ropeMat);
    }
}
