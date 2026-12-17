import * as THREE from 'three';

/**
 * Procedural fire: flame tongues drawn by a noise shader on quads that turn to
 * face the camera around their own axis, plus the canvas textures (rune circle,
 * soft glow, scorch mark) used by the bosses' summoning magic.
 *
 * Every flame shares one program and one clock, so a hundred flames cost a
 * hundred small draw calls and no extra shader compiles.
 */

/** Shared time uniform. Advanced once per frame by the effects manager. */
export const fireClock = { value: 0 };

export function tickFire(dt) {
    fireClock.value += dt;
}

const FLAME_VERT = /* glsl */ `
uniform vec3 uAxis;
varying vec2 vUv;
void main() {
    vUv = uv;
    vec3 sx = vec3(modelMatrix[0].x, modelMatrix[0].y, modelMatrix[0].z);
    vec3 sy = vec3(modelMatrix[1].x, modelMatrix[1].y, modelMatrix[1].z);
    vec4 centre = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    // The flame grows along uAxis and spins around it to face the camera.
    vec3 up = (viewMatrix * vec4(uAxis, 0.0)).xyz;
    float upLen = max(length(up.xy), 0.0001);
    vec3 upDir = vec3(up.xy / upLen, 0.0);
    vec3 right = vec3(upDir.y, -upDir.x, 0.0);
    // Seen end-on the tongue would collapse to a line; keep some of its length.
    float foreshorten = mix(0.45, 1.0, clamp(upLen, 0.0, 1.0));
    vec3 p = centre.xyz + right * position.x * length(sx) + upDir * position.y * length(sy) * foreshorten;
    gl_Position = projectionMatrix * vec4(p, 1.0);
}`;

const FLAME_FRAG = /* glsl */ `
uniform float uTime;
uniform float uSeed;
uniform float uSpeed;
uniform float uIntensity;
uniform float uAlpha;
uniform float uRound;
uniform vec3 uCore;
uniform vec3 uMid;
uniform vec3 uEdge;
varying vec2 vUv;

float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
        v += a * noise(p);
        p = p * 2.03 + 17.7;
        a *= 0.5;
    }
    return v;
}

void main() {
    float t = uTime * uSpeed;
    float y = vUv.y;
    float x = (vUv.x - 0.5) * 2.0;

    // Rising turbulence bends the tongue more the higher it climbs.
    float warp = fbm(vec2(x * 1.4 + uSeed, y * 1.6 - t * 1.5));
    x += (warp - 0.5) * 1.15 * (0.12 + y);

    float body = fbm(vec2(x * 2.6 + uSeed * 3.1, y * 2.2 - t * 2.6));
    float lick = fbm(vec2(x * 6.0 - uSeed, y * 5.0 - t * 4.6));

    // A bulb at the root narrowing to a point; the noise then tears it into tongues.
    // With uRound the bulb closes at the root too, for a flame that stands on open ground.
    float halfWidth = mix(0.86, 0.10, smoothstep(0.0, 1.0, y)) * mix(1.0, smoothstep(-0.12, 0.24, y), uRound);
    float prof = clamp(1.0 - abs(x) / halfWidth, 0.0, 1.0);
    float heat = prof * 1.15 + (body - 0.5) * 1.2 + (lick - 0.5) * 0.5 - y * 0.85;
    heat *= smoothstep(0.0, 0.05, y) * smoothstep(0.0, 0.2, prof);
    heat = clamp(heat, 0.0, 1.0);

    vec3 col = mix(uEdge, uMid, smoothstep(0.08, 0.5, heat));
    col = mix(col, uCore, smoothstep(0.62, 1.0, heat) * 0.9);
    float a = smoothstep(0.05, 0.3, heat) * uAlpha;
    gl_FragColor = vec4(col * uIntensity * 0.72, a);
}`;

let flameGeo = null;
function getFlameGeometry() {
    if (!flameGeo) {
        flameGeo = new THREE.PlaneGeometry(1, 1);
        flameGeo.translate(0, 0.5, 0); // rooted at the base
        flameGeo.userData.shared = true;
    }
    return flameGeo;
}

const _c = new THREE.Color();
const _hsl = { h: 0, s: 0, l: 0 };

/**
 * Three-stop flame ramp from a spell's two colours: white-hot heart, the body
 * colour, and a deeper, redder (or darker) fringe.
 */
export function firePalette(colorHex = 0xff5a14, coreHex = 0xfff08a) {
    const core = new THREE.Color(coreHex);
    const mid = new THREE.Color(colorHex);
    _c.set(colorHex).getHSL(_hsl);
    // Warm fires fall off toward red, cold ones toward a deeper shade of themselves.
    const warm = _hsl.h < 0.14 || _hsl.h > 0.92;
    const edge = new THREE.Color().setHSL(warm ? Math.max(0, _hsl.h - 0.045) : _hsl.h + 0.03, Math.min(1, _hsl.s * 1.05), _hsl.l * 0.42);
    return { core, mid, edge };
}

/**
 * One flame tongue.
 * @param {object} o palette (from firePalette), width, height, intensity (HDR, >1 blooms),
 *                   alpha, speed, axis: the world direction the flame grows in, and round: 1 to close it at the root.
 */
export function makeFlame({ palette, width = 1, height = 1.6, intensity = 2.2, alpha = 1, speed = 1, axis = null, round = 0 } = {}) {
    const pal = palette || firePalette();
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uTime: fireClock,
            uSeed: { value: Math.random() * 40 },
            uSpeed: { value: speed },
            uIntensity: { value: intensity },
            uAlpha: { value: alpha },
            uRound: { value: round },
            uCore: { value: pal.core },
            uMid: { value: pal.mid },
            uEdge: { value: pal.edge },
            uAxis: { value: axis ? axis.clone().normalize() : new THREE.Vector3(0, 1, 0) },
        },
        vertexShader: FLAME_VERT,
        fragmentShader: FLAME_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
        toneMapped: false,
    });
    const mesh = new THREE.Mesh(getFlameGeometry(), mat);
    mesh.scale.set(width, height, 1);
    mesh.frustumCulled = false; // the shader moves the quad, so its bounds mean nothing
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 4;
    mesh.userData.isFlame = true;
    return mesh;
}

// ---------------------------------------------------------------------------
// Canvas textures
// ---------------------------------------------------------------------------
const texCache = {};

function canvasTexture(key, size, draw) {
    if (texCache[key]) return texCache[key];
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    draw(c.getContext('2d'), size);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.userData.shared = true;
    texCache[key] = tex;
    return tex;
}

/** Summoning circle: twin rings, a ring of glyphs and two interlocked triangles. White on black, used additively. */
export function getRuneCircleTexture() {
    return canvasTexture('rune', 512, (ctx, s) => {
        const c = s / 2;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, s, s);
        ctx.strokeStyle = '#fff';
        ctx.fillStyle = '#fff';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = '#fff';
        ctx.shadowBlur = 10;

        const ring = (r, w) => {
            ctx.lineWidth = w;
            ctx.beginPath();
            ctx.arc(c, c, r, 0, Math.PI * 2);
            ctx.stroke();
        };
        ring(244, 7);
        ring(226, 2);
        ring(186, 3);
        ring(92, 2.5);

        // Glyph band between the outer rings.
        ctx.shadowBlur = 5;
        ctx.lineWidth = 3;
        const glyphs = 24;
        for (let i = 0; i < glyphs; i++) {
            const a = (i / glyphs) * Math.PI * 2;
            ctx.save();
            ctx.translate(c + Math.cos(a) * 206, c + Math.sin(a) * 206);
            ctx.rotate(a + Math.PI / 2);
            ctx.beginPath();
            switch (i % 6) {
                case 0: ctx.moveTo(-6, 9); ctx.lineTo(0, -9); ctx.lineTo(6, 9); break;
                case 1: ctx.moveTo(-6, -9); ctx.lineTo(6, -9); ctx.moveTo(0, -9); ctx.lineTo(0, 9); break;
                case 2: ctx.moveTo(-6, -9); ctx.lineTo(6, 0); ctx.lineTo(-6, 9); break;
                case 3: ctx.moveTo(0, -9); ctx.lineTo(0, 9); ctx.moveTo(-6, -2); ctx.lineTo(6, 4); break;
                case 4: ctx.arc(0, 0, 7, 0.4, Math.PI * 1.8); break;
                default: ctx.moveTo(-6, 9); ctx.lineTo(-6, -9); ctx.lineTo(6, -2); ctx.lineTo(-6, 3); break;
            }
            ctx.stroke();
            ctx.restore();
        }

        // Interlocked triangles.
        ctx.shadowBlur = 10;
        ctx.lineWidth = 4;
        for (const off of [-Math.PI / 2, Math.PI / 2]) {
            ctx.beginPath();
            for (let i = 0; i <= 3; i++) {
                const a = off + (i / 3) * Math.PI * 2;
                const px = c + Math.cos(a) * 186;
                const py = c + Math.sin(a) * 186;
                if (i === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            }
            ctx.stroke();
        }

        // Spokes and studs.
        ctx.lineWidth = 2;
        for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
            ctx.beginPath();
            ctx.moveTo(c + Math.cos(a) * 92, c + Math.sin(a) * 92);
            ctx.lineTo(c + Math.cos(a) * 160, c + Math.sin(a) * 160);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(c + Math.cos(a) * 160, c + Math.sin(a) * 160, 5, 0, Math.PI * 2);
            ctx.fill();
        }
    });
}

/** A strip with lit edges and a faint middle, its ends fading out: the warning for a blow along a line. White on black, used additively. */
export function getStripTexture() {
    return canvasTexture('strip', 256, (ctx, s) => {
        const img = ctx.createImageData(s, s);
        const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
        for (let y = 0; y < s; y++) {
            const v = Math.abs((y + 0.5) / s - 0.5) * 2;                                    // 0 down the middle, 1 at the sides
            const side = ease((1 - v) / 0.07) * (0.3 + 0.7 * Math.exp(-(((v - 0.88) / 0.07) ** 2)) + 0.12 * v);
            for (let x = 0; x < s; x++) {
                const u = (x + 0.5) / s;
                const end = ease(u / 0.1) * ease((1 - u) / 0.035);
                const k = Math.round(255 * Math.min(1, side) * end);
                img.data.set([k, k, k, 255], (y * s + x) * 4);
            }
        }
        ctx.putImageData(img, 0, 0);
    });
}

/** Soft radial falloff: ground glow, halos, smoke puffs. */
export function getGlowTexture() {
    return canvasTexture('glow', 128, (ctx, s) => {
        const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
        g.addColorStop(0, 'rgba(255,255,255,1)');
        g.addColorStop(0.25, 'rgba(255,255,255,0.62)');
        g.addColorStop(0.6, 'rgba(255,255,255,0.16)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, s, s);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, s, s);
    });
}

/** Burnt ground: an irregular char stain with glowing cracks. RGB is the ember glow, alpha the stain. */
export function getScorchTexture() {
    return canvasTexture('scorch', 256, (ctx, s) => {
        const c = s / 2;
        ctx.clearRect(0, 0, s, s);
        // Blotchy char: many overlapping soft discs.
        for (let i = 0; i < 46; i++) {
            const a = (i * 2.399) % (Math.PI * 2);
            const d = (i % 9) / 9 * c * 0.62;
            const r = c * (0.2 + ((i * 37) % 17) / 17 * 0.24);
            const g = ctx.createRadialGradient(c + Math.cos(a) * d, c + Math.sin(a) * d, 0, c + Math.cos(a) * d, c + Math.sin(a) * d, r);
            g.addColorStop(0, 'rgba(8,5,4,0.34)');
            g.addColorStop(1, 'rgba(8,5,4,0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, s, s);
        }
        // Ember cracks radiating from the strike.
        ctx.lineCap = 'round';
        for (let i = 0; i < 11; i++) {
            let a = (i / 11) * Math.PI * 2 + (i % 3) * 0.21;
            let px = c;
            let py = c;
            ctx.strokeStyle = `rgba(255,${120 + (i % 4) * 22},40,0.9)`;
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(px, py);
            const steps = 5 + (i % 3);
            for (let k = 0; k < steps; k++) {
                a += ((k * 13 + i * 7) % 10 - 4.5) * 0.09;
                const len = c * (0.11 + ((i + k) % 4) * 0.022);
                px += Math.cos(a) * len;
                py += Math.sin(a) * len;
                ctx.lineTo(px, py);
            }
            ctx.stroke();
        }
        const core = ctx.createRadialGradient(c, c, 0, c, c, c * 0.3);
        core.addColorStop(0, 'rgba(255,190,90,0.85)');
        core.addColorStop(1, 'rgba(255,120,30,0)');
        ctx.fillStyle = core;
        ctx.fillRect(0, 0, s, s);
    });
}
