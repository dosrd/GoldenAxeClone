import * as THREE from 'three';
import { TOUCH } from '../platform.js';
import { FIGHTER_LIGHT } from './lights.js';

/**
 * HDR render pipeline (WebGL2).
 *
 *   scene -> HDR target (+ depth)            linear half-float, optional MSAA
 *        -> ambient occlusion (half res)     depth-only, normals rebuilt from depth
 *        -> bloom mip chain                  13-tap downsample / tent upsample
 *        -> light shafts (quarter res)       radial blur of the sky mask toward the sun
 *        -> composite                        depth of field, AO, bloom, shafts,
 *                                            filmic tone map, grade, vignette
 *        -> outlines                         FXAA where the depth steps, so faces keep their detail
 *        -> present                          sharp upscale to the screen's own pixels, film grain
 *
 * Resolution adapts to the measured frame time so the game holds its frame
 * rate instead of always rendering every retina pixel. Where the browser sets
 * the pace and not the graphics card, it leaves the picture alone.
 */

// ---------------------------------------------------------------------------
// Atmosphere: one height-fog model for every material in the scene.
// ---------------------------------------------------------------------------
export const ATMOSPHERE = {
    uFogSunDir: { value: new THREE.Vector3(0.3, 0.4, -0.8).normalize() },
    uFogSunColor: { value: new THREE.Color(0xffd9a0) },
    // x: height falloff, y: base height, z: sun in-scatter amount, w: distance fog floor
    uFogParams: { value: new THREE.Vector4(0.11, 0.0, 0.6, 0.18) },
};

let atmosphereInstalled = false;

export function applyAtmosphereUniforms(shader) {
    shader.uniforms.uFogSunDir = ATMOSPHERE.uFogSunDir;
    shader.uniforms.uFogSunColor = ATMOSPHERE.uFogSunColor;
    shader.uniforms.uFogParams = ATMOSPHERE.uFogParams;
    shader.uniforms.uFighterLight = FIGHTER_LIGHT;
}

export function installAtmosphere() {
    if (atmosphereInstalled) return;
    atmosphereInstalled = true;

    THREE.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
    varying float vFogDepth;
    varying vec3 vFogWorld;
#endif`;

    // World position rebuilt from the view-space position, so it is correct for
    // skinned, instanced and sprite geometry alike.
    THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
    vFogDepth = - mvPosition.z;
    vFogWorld = transpose( mat3( viewMatrix ) ) * mvPosition.xyz + cameraPosition;
#endif`;

    THREE.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
    uniform vec3 fogColor;
    varying float vFogDepth;
    varying vec3 vFogWorld;
    uniform vec3 uFogSunDir;
    uniform vec3 uFogSunColor;
    uniform vec4 uFogParams;
    #ifdef FOG_EXP2
        uniform float fogDensity;
    #else
        uniform float fogNear;
        uniform float fogFar;
    #endif
#endif`;

    THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
    #ifdef FOG_EXP2
        vec3 fogRay = vFogWorld - cameraPosition;
        float fogDist = length( fogRay );
        vec3 fogDir = fogRay / max( fogDist, 1e-4 );
        float fogB = uFogParams.x;
        float fogRy = abs( fogDir.y ) < 1e-3 ? 1e-3 : fogDir.y;
        // Analytic integral of exponential height fog along the view ray.
        float fogHeight = fogDensity * exp( - ( cameraPosition.y - uFogParams.y ) * fogB )
            * ( 1.0 - exp( - fogDist * fogRy * fogB ) ) / ( fogRy * fogB );
        float fogAmount = fogHeight + fogDist * fogDensity * uFogParams.w;
        float fogFactor = 1.0 - exp( - fogAmount );
        float fogSun = pow( max( dot( fogDir, uFogSunDir ), 0.0 ), 6.0 );
        vec3 fogTint = mix( fogColor, uFogSunColor, clamp( fogSun * uFogParams.z, 0.0, 1.0 ) );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTint, clamp( fogFactor, 0.0, 1.0 ) );
    #else
        float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
    #endif
#endif`;

    // A material may read its colour map sharper than its distance calls for (fighters do: characterForge.js).
    THREE.ShaderChunk.map_fragment = THREE.ShaderChunk.map_fragment.replace('texture2D( map, vMapUv )', /* glsl */ `
#ifdef MAP_BIAS
        texture2D( map, vMapUv, MAP_BIAS )
#else
        texture2D( map, vMapUv )
#endif
    `);

    // Every built-in material picks the shared uniforms up through the default hook.
    THREE.Material.prototype.onBeforeCompile = function (shader) {
        applyAtmosphereUniforms(shader);
    };
}

// ---------------------------------------------------------------------------
// Fullscreen pass helper
// ---------------------------------------------------------------------------
const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;

class FullscreenPass {
    constructor(fragmentShader, uniforms, defines = {}) {
        this.material = new THREE.ShaderMaterial({
            vertexShader: FS_VERT,
            fragmentShader,
            uniforms,
            defines,
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
            fog: false,
        });
        this.material.onBeforeCompile = () => {};
        // One oversized triangle covers the viewport with no diagonal seam.
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
        this.mesh = new THREE.Mesh(geo, this.material);
        this.mesh.frustumCulled = false;
        this.scene = new THREE.Scene();
        this.scene.add(this.mesh);
        this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    }

    get uniforms() {
        return this.material.uniforms;
    }

    render(renderer, target) {
        renderer.setRenderTarget(target);
        renderer.render(this.scene, this.camera);
    }

    dispose() {
        this.mesh.geometry.dispose();
        this.material.dispose();
    }
}

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------
const DEPTH_UTIL = /* glsl */ `
uniform sampler2D tDepth;
uniform vec2 uNearFar;
uniform vec4 uProj; // x: 1/P00, y: 1/P11, zw: depth texture size
// Snap to the centre of the depth texel actually sampled, so positions rebuilt
// at reduced resolution stay exactly on the surface.
vec2 snapUv( vec2 uv ) {
    return ( floor( uv * uProj.zw ) + 0.5 ) / uProj.zw;
}
float linearDepth( vec2 uv ) {
    float d = texture2D( tDepth, uv ).x;
    float n = uNearFar.x;
    float f = uNearFar.y;
    return ( n * f ) / ( f - d * ( f - n ) );
}
vec3 viewPos( vec2 uv, float z ) {
    return vec3( ( uv * 2.0 - 1.0 ) * uProj.xy * z, -z );
}`;

const AO_FRAG = /* glsl */ `
varying vec2 vUv;
uniform vec2 uTexel;
uniform float uRadius;
uniform float uIntensity;
uniform float uFrame;
${DEPTH_UTIL}

float ign( vec2 p ) {
    return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
}

void main() {
    vec2 uv0 = snapUv( vUv );
    float z = linearDepth( uv0 );
    if ( z > uNearFar.y * 0.92 ) { gl_FragColor = vec4( 1.0 ); return; }
    vec3 p = viewPos( uv0, z );

    // Normal from the closer of each pair of neighbours, which keeps edges clean.
    vec2 dt = 1.0 / uProj.zw;
    float zl = linearDepth( uv0 - vec2( dt.x, 0.0 ) );
    float zr = linearDepth( uv0 + vec2( dt.x, 0.0 ) );
    float zd = linearDepth( uv0 - vec2( 0.0, dt.y ) );
    float zu = linearDepth( uv0 + vec2( 0.0, dt.y ) );
    vec3 dx = abs( zl - z ) < abs( zr - z )
        ? p - viewPos( uv0 - vec2( dt.x, 0.0 ), zl )
        : viewPos( uv0 + vec2( dt.x, 0.0 ), zr ) - p;
    vec3 dy = abs( zd - z ) < abs( zu - z )
        ? p - viewPos( uv0 - vec2( 0.0, dt.y ), zd )
        : viewPos( uv0 + vec2( 0.0, dt.y ), zu ) - p;
    vec3 n = normalize( cross( dx, dy ) );

    float radiusPx = uRadius / ( z * uProj.y * 2.0 ) / uTexel.y;
    radiusPx = clamp( radiusPx, 3.0, 90.0 );
    float angle = ign( gl_FragCoord.xy + uFrame * 5.3 ) * 6.2831853;
    float sum = 0.0;
    for ( int i = 0; i < AO_SAMPLES; i++ ) {
        float t = ( float( i ) + 0.5 ) / float( AO_SAMPLES );
        float a = angle + t * 6.2831853 * 2.4;
        vec2 uv2 = snapUv( vUv + vec2( cos( a ), sin( a ) ) * t * radiusPx * uTexel );
        float z2 = linearDepth( uv2 );
        vec3 v = viewPos( uv2, z2 ) - p;
        float vv = dot( v, v );
        float vn = dot( v, n );
        float falloff = max( 0.0, 1.0 - vv / ( uRadius * uRadius ) );
        sum += max( 0.0, vn - 0.004 * z - 0.012 ) / ( vv + 0.01 ) * falloff;
    }
    float ao = max( 0.0, 1.0 - uIntensity * sum / float( AO_SAMPLES ) );
    gl_FragColor = vec4( ao, ao, ao, 1.0 );
}`;

const AO_BLUR_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tAO;
uniform vec2 uDir;
${DEPTH_UTIL}
void main() {
    float z = linearDepth( vUv );
    float total = 0.0;
    float weight = 0.0;
    for ( int i = -4; i <= 4; i++ ) {
        vec2 uv2 = vUv + uDir * float( i );
        float z2 = linearDepth( uv2 );
        float w = exp( - float( i * i ) * 0.09 ) * max( 0.0, 1.0 - abs( z2 - z ) / ( 0.06 * z + 0.02 ) );
        total += texture2D( tAO, uv2 ).r * w;
        weight += w;
    }
    float ao = weight > 0.0 ? total / weight : 1.0;
    gl_FragColor = vec4( ao, ao, ao, 1.0 );
}`;

const DOWNSAMPLE_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSource;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;

vec3 prefilter( vec3 c ) {
    #ifdef PREFILTER
        // Clamp fireflies, then a soft-knee brightness threshold.
        c = min( c, vec3( 24.0 ) );
        float br = max( c.r, max( c.g, c.b ) );
        float soft = clamp( br - uThreshold + uKnee, 0.0, 2.0 * uKnee );
        soft = soft * soft / ( 4.0 * uKnee + 1e-4 );
        return c * max( soft, br - uThreshold ) / max( br, 1e-4 );
    #else
        return c;
    #endif
}

void main() {
    vec2 t = uTexel;
    vec3 a = texture2D( tSource, vUv + t * vec2( -2.0,  2.0 ) ).rgb;
    vec3 b = texture2D( tSource, vUv + t * vec2(  0.0,  2.0 ) ).rgb;
    vec3 c = texture2D( tSource, vUv + t * vec2(  2.0,  2.0 ) ).rgb;
    vec3 d = texture2D( tSource, vUv + t * vec2( -2.0,  0.0 ) ).rgb;
    vec3 e = texture2D( tSource, vUv ).rgb;
    vec3 f = texture2D( tSource, vUv + t * vec2(  2.0,  0.0 ) ).rgb;
    vec3 g = texture2D( tSource, vUv + t * vec2( -2.0, -2.0 ) ).rgb;
    vec3 h = texture2D( tSource, vUv + t * vec2(  0.0, -2.0 ) ).rgb;
    vec3 i = texture2D( tSource, vUv + t * vec2(  2.0, -2.0 ) ).rgb;
    vec3 j = texture2D( tSource, vUv + t * vec2( -1.0,  1.0 ) ).rgb;
    vec3 k = texture2D( tSource, vUv + t * vec2(  1.0,  1.0 ) ).rgb;
    vec3 l = texture2D( tSource, vUv + t * vec2( -1.0, -1.0 ) ).rgb;
    vec3 m = texture2D( tSource, vUv + t * vec2(  1.0, -1.0 ) ).rgb;
    vec3 col = e * 0.125 + ( a + c + g + i ) * 0.03125 + ( b + d + f + h ) * 0.0625 + ( j + k + l + m ) * 0.125;
    gl_FragColor = vec4( prefilter( col ), 1.0 );
}`;

const UPSAMPLE_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSource; // smaller mip
uniform sampler2D tBase;   // this mip
uniform vec2 uTexel;       // texel of the smaller mip
uniform float uSpread;
void main() {
    vec2 t = uTexel;
    vec3 s = texture2D( tSource, vUv + t * vec2( -1.0,  1.0 ) ).rgb
           + texture2D( tSource, vUv + t * vec2(  0.0,  1.0 ) ).rgb * 2.0
           + texture2D( tSource, vUv + t * vec2(  1.0,  1.0 ) ).rgb
           + texture2D( tSource, vUv + t * vec2( -1.0,  0.0 ) ).rgb * 2.0
           + texture2D( tSource, vUv ).rgb * 4.0
           + texture2D( tSource, vUv + t * vec2(  1.0,  0.0 ) ).rgb * 2.0
           + texture2D( tSource, vUv + t * vec2( -1.0, -1.0 ) ).rgb
           + texture2D( tSource, vUv + t * vec2(  0.0, -1.0 ) ).rgb * 2.0
           + texture2D( tSource, vUv + t * vec2(  1.0, -1.0 ) ).rgb;
    gl_FragColor = vec4( texture2D( tBase, vUv ).rgb + s * ( uSpread / 16.0 ), 1.0 );
}`;

const SHAFT_MASK_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform vec2 uSunUv;
uniform float uAspect;
void main() {
    float d = texture2D( tDepth, vUv ).x;
    vec3 c = texture2D( tScene, vUv ).rgb;
    float sky = step( 0.99995, d );
    vec2 delta = ( vUv - uSunUv ) * vec2( uAspect, 1.0 );
    float glow = exp( - dot( delta, delta ) * 5.0 );
    gl_FragColor = vec4( min( c, vec3( 6.0 ) ) * sky * ( 0.25 + glow ), 1.0 );
}`;

const SHAFT_BLUR_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSource;
uniform vec2 uSunUv;
uniform float uDensity;
uniform float uDecay;
float ign( vec2 p ) {
    return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
}
void main() {
    vec2 delta = ( vUv - uSunUv ) * ( uDensity / float( SHAFT_SAMPLES ) );
    vec2 uv = vUv - delta * ign( gl_FragCoord.xy );
    vec3 sum = vec3( 0.0 );
    float illum = 1.0;
    for ( int i = 0; i < SHAFT_SAMPLES; i++ ) {
        sum += texture2D( tSource, uv ).rgb * illum;
        illum *= uDecay;
        uv -= delta;
    }
    gl_FragColor = vec4( sum / float( SHAFT_SAMPLES ), 1.0 );
}`;

const COMPOSITE_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tAO;
uniform sampler2D tBlurNear;
uniform sampler2D tBlurFar;
uniform sampler2D tShafts;
uniform float uExposure;
uniform float uBloom;
uniform float uAOStrength;
uniform float uShafts;
uniform vec3 uShaftColor;
uniform vec3 uDof;        // x: focus distance, y: range, z: max blur
uniform vec3 uGrade;      // x: contrast, y: saturation, z: vignette
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform float uFlash;
uniform float uDamage;
uniform float uTime;
uniform vec2 uResolution;
${DEPTH_UTIL}

// ACES filmic fit (Stephen Hill)
vec3 rrtOdt( vec3 v ) {
    vec3 a = v * ( v + 0.0245786 ) - 0.000090537;
    vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
    return a / b;
}
vec3 aces( vec3 color ) {
    const mat3 inM = mat3(
        0.59719, 0.07600, 0.02840,
        0.35458, 0.90834, 0.13383,
        0.04823, 0.01566, 0.83777 );
    const mat3 outM = mat3(
         1.60475, -0.10208, -0.00327,
        -0.53108,  1.10813, -0.07276,
        -0.07367, -0.00605,  1.07602 );
    return clamp( outM * rrtOdt( inM * color ), 0.0, 1.0 );
}
float hash( vec2 p ) {
    vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
    p3 += dot( p3, p3.yzx + 33.33 );
    return fract( ( p3.x + p3.y ) * p3.z );
}

void main() {
    vec3 color = texture2D( tScene, vUv ).rgb;

    #ifdef USE_DOF
        float z = linearDepth( vUv );
        float coc = clamp( ( z - uDof.x ) / uDof.y, 0.0, 1.0 ) * uDof.z;
        vec3 nearBlur = texture2D( tBlurNear, vUv ).rgb;
        vec3 farBlur = texture2D( tBlurFar, vUv ).rgb;
        color = mix( color, mix( nearBlur, farBlur, clamp( coc * 2.0 - 1.0, 0.0, 1.0 ) ), clamp( coc * 2.0, 0.0, 1.0 ) );
    #endif

    #ifdef USE_AO
        float ao = texture2D( tAO, vUv ).r;
        // Occlusion fades on bright, self-lit pixels so fire and sky stay clean.
        float lum = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
        color *= mix( 1.0, ao, uAOStrength * ( 1.0 - clamp( lum * 0.35, 0.0, 1.0 ) ) );
    #endif

    color += texture2D( tBloom, vUv ).rgb * uBloom;

    #ifdef USE_SHAFTS
        color += texture2D( tShafts, vUv ).rgb * uShaftColor * uShafts;
    #endif

    color += vec3( 0.75, 0.85, 1.0 ) * uFlash;
    color = aces( color * uExposure );

    // Display-referred grade: split tone, contrast, saturation.
    float l = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
    color *= mix( uShadowTint, uHighlightTint, smoothstep( 0.0, 1.0, l ) );
    // Contrast pivots on mid-grey as a power curve, so shadows deepen without clipping to black.
    color = 0.18 * pow( max( color, vec3( 0.0 ) ) / 0.18, vec3( uGrade.x ) );
    l = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
    color = mix( vec3( l ), color, uGrade.y );

    vec2 q = vUv - 0.5;
    float vig = smoothstep( 0.95, 0.25, length( q * vec2( 1.0, 0.82 ) ) );
    color *= mix( 1.0, vig, uGrade.z );
    // Red pulse at the frame edge when the player is hurt.
    color = mix( color, vec3( 0.55, 0.02, 0.0 ), ( 1.0 - vig ) * uDamage );

    color = pow( clamp( color, 0.0, 1.0 ), vec3( 1.0 / 2.2 ) );
    // Dither the step down to 8 bits. The film grain comes last, after sharpening.
    color += ( hash( gl_FragCoord.xy + fract( uTime ) * 91.7 ) - 0.5 ) / 255.0;
    gl_FragColor = vec4( clamp( color, 0.0, 1.0 ), 1.0 );
}`;

// FXAA 3.11 (quality variant, short search), on outlines first of all.
//
// MSAA averages light before the tone map, so an edge between something very bright and something dark
// still shows steps. FXAA hides them, but in a fight a face is some forty pixels tall: an eye is as small
// as the steps are, and is smeared with them. The depth buffer tells the two apart. It steps at an
// outline; an eye, a lip or a seam is only paint on a surface.
const OUTLINE_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSource;
uniform vec2 uTexel;
uniform float uEverywhere; // how much of it every other edge gets
${DEPTH_UTIL}

float luma( vec3 c ) { return dot( c, vec3( 0.299, 0.587, 0.114 ) ); }

float lumaAt( vec2 uv ) { return luma( texture2D( tSource, uv ).rgb ); }

vec3 fxaa( vec2 uv, vec3 rgbM ) {
    vec2 dx = vec2( uTexel.x, 0.0 );
    vec2 dy = vec2( 0.0, uTexel.y );
    float lM = luma( rgbM );
    float lN = lumaAt( uv - dy ), lS = lumaAt( uv + dy ), lW = lumaAt( uv - dx ), lE = lumaAt( uv + dx );
    float lMin = min( lM, min( min( lN, lS ), min( lW, lE ) ) );
    float lMax = max( lM, max( max( lN, lS ), max( lW, lE ) ) );
    float range = lMax - lMin;
    // Leave fine, low-contrast material detail alone.
    if ( range < max( 0.035, lMax * 0.085 ) ) return rgbM;

    // Does the edge run along the rows or the columns, and on which side of this pixel is it?
    float lNW = lumaAt( uv - dx - dy ), lNE = lumaAt( uv + dx - dy ), lSW = lumaAt( uv - dx + dy ), lSE = lumaAt( uv + dx + dy );
    bool rows = abs( lNW + lSW - 2.0 * lW ) + 2.0 * abs( lN + lS - 2.0 * lM ) + abs( lNE + lSE - 2.0 * lE )
        >= abs( lNW + lNE - 2.0 * lN ) + 2.0 * abs( lW + lE - 2.0 * lM ) + abs( lSW + lSE - 2.0 * lS );
    float l1 = rows ? lN : lW;
    float l2 = rows ? lS : lE;
    bool before = abs( l1 - lM ) >= abs( l2 - lM );
    vec2 along = rows ? dx : dy;
    vec2 over = ( rows ? dy : dx ) * ( before ? -1.0 : 1.0 );
    float mid = 0.5 * ( lM + ( before ? l1 : l2 ) );
    float end = 0.25 * max( abs( l1 - lM ), abs( l2 - lM ) );

    // Follow it both ways, as far as it goes.
    vec2 at = uv + 0.5 * over;
    float d1 = 1.0;
    float d2 = 1.0;
    float e1 = lumaAt( at - along ) - mid;
    float e2 = lumaAt( at + along ) - mid;
    for ( int i = 0; i < 2; i ++ ) {
        float stride = i == 0 ? 1.5 : 2.0;
        if ( abs( e1 ) < end ) { d1 += stride; e1 = lumaAt( at - along * d1 ) - mid; }
        if ( abs( e2 ) < end ) { d2 += stride; e2 = lumaAt( at + along * d2 ) - mid; }
    }

    // Where it steps over to the next row, take in some of that row: more, the nearer the step.
    bool stepsOver = ( ( d1 < d2 ? e1 : e2 ) < 0.0 ) != ( lM < mid );
    float shift = stepsOver ? 0.5 - min( d1, d2 ) / ( d1 + d2 ) : 0.0;
    // A thin line or a single bright pixel has no length to follow. Those are only softened.
    float alone = smoothstep( 0.0, 1.0, abs( ( 2.0 * ( lN + lS + lW + lE ) + lNW + lNE + lSW + lSE ) / 12.0 - lM ) / range );
    shift = max( shift, 0.5 * alone * alone );
    return texture2D( tSource, uv + over * shift ).rgb;
}

void main() {
    vec3 color = texture2D( tSource, vUv ).rgb;
    float amount = uEverywhere;
    if ( amount < 1.0 ) {
        // Second difference: nothing on a flat surface, however steeply it is seen, and large at a step.
        vec2 dx = vec2( uTexel.x, 0.0 );
        vec2 dy = vec2( 0.0, uTexel.y );
        float z = linearDepth( vUv );
        float bend = max(
            abs( linearDepth( vUv - dx ) + linearDepth( vUv + dx ) - 2.0 * z ),
            abs( linearDepth( vUv - dy ) + linearDepth( vUv + dy ) - 2.0 * z ) ) / z;
        amount = max( amount, smoothstep( 0.001, 0.003, bend ) );
    }
    if ( amount > 0.0 ) color = mix( color, fxaa( vUv, color ), amount );
    gl_FragColor = vec4( color, 1.0 );
}`;

// Draws the finished picture at the screen's own resolution. Left to the browser, a smaller canvas is
// stretched with a plain blur, and that blur is as wide as an eye.
const PRESENT_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSource;
uniform vec2 uTexel;     // a texel of the picture, not of the screen
uniform float uSharpen;  // 0 when the picture is already as large as the screen
uniform float uGrain;
uniform float uTime;

float luma( vec3 c ) { return dot( c, vec3( 0.299, 0.587, 0.114 ) ); }
float hash( vec2 p ) {
    vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
    p3 += dot( p3, p3.yzx + 33.33 );
    return fract( ( p3.x + p3.y ) * p3.z );
}

// Catmull-Rom, then contrast-adaptive sharpening.
vec3 enlarge( vec2 uv ) {
    // The corners of its 4x4 texels weigh next to nothing, which leaves five bilinear reads.
    vec2 p = uv / uTexel;
    vec2 base = floor( p - 0.5 ) + 0.5;
    vec2 f = p - base;
    vec2 w0 = f * ( -0.5 + f * ( 1.0 - 0.5 * f ) );
    vec2 w1 = 1.0 + f * f * ( -2.5 + 1.5 * f );
    vec2 w2 = f * ( 0.5 + f * ( 2.0 - 1.5 * f ) );
    vec2 w3 = f * f * ( -0.5 + 0.5 * f );
    vec2 w12 = w1 + w2;
    vec2 t0 = ( base - 1.0 ) * uTexel;
    vec2 t12 = ( base + w2 / w12 ) * uTexel;
    vec2 t3 = ( base + 2.0 ) * uTexel;
    float kN = w12.x * w0.y, kW = w0.x * w12.y, kC = w12.x * w12.y, kE = w3.x * w12.y, kS = w12.x * w3.y;
    vec3 color = ( texture2D( tSource, vec2( t12.x, t0.y ) ).rgb * kN
                 + texture2D( tSource, vec2( t0.x, t12.y ) ).rgb * kW
                 + texture2D( tSource, t12 ).rgb * kC
                 + texture2D( tSource, vec2( t3.x, t12.y ) ).rgb * kE
                 + texture2D( tSource, vec2( t12.x, t3.y ) ).rgb * kS ) / ( kN + kW + kC + kE + kS );

    vec3 a = texture2D( tSource, base * uTexel ).rgb;
    vec3 b = texture2D( tSource, ( base + vec2( 1.0, 0.0 ) ) * uTexel ).rgb;
    vec3 c = texture2D( tSource, ( base + vec2( 0.0, 1.0 ) ) * uTexel ).rgb;
    vec3 d = texture2D( tSource, ( base + 1.0 ) * uTexel ).rgb;
    vec3 n = texture2D( tSource, uv - vec2( 0.0, uTexel.y ) ).rgb;
    vec3 s = texture2D( tSource, uv + vec2( 0.0, uTexel.y ) ).rgb;
    vec3 e = texture2D( tSource, uv + vec2( uTexel.x, 0.0 ) ).rgb;
    vec3 w = texture2D( tSource, uv - vec2( uTexel.x, 0.0 ) ).rgb;
    vec3 mn = min( min( min( a, b ), min( c, d ) ), min( min( n, s ), min( e, w ) ) );
    vec3 mx = max( max( max( a, b ), max( c, d ) ), max( max( n, s ), max( e, w ) ) );

    // Sharpen less where the result would have to clip, and never past what is already around the pixel:
    // that is what keeps bright and dark halos off the outlines.
    float lo = luma( mn );
    float hi = luma( mx );
    float room = sqrt( clamp( min( lo, 1.0 - hi ) / max( hi, 1e-3 ), 0.0, 1.0 ) );
    color += ( color - 0.25 * ( n + s + e + w ) ) * ( uSharpen * room );
    return clamp( color, mn, mx );
}

void main() {
    vec3 color = uSharpen > 0.0 ? enlarge( vUv ) : texture2D( tSource, vUv ).rgb;
    color += ( hash( gl_FragCoord.xy + fract( uTime ) * 91.7 ) - 0.5 ) * uGrain;
    gl_FragColor = vec4( clamp( color, 0.0, 1.0 ), 1.0 );
}`;

// ---------------------------------------------------------------------------
// Quality presets
// ---------------------------------------------------------------------------
// `smallShadows`: whether far and small scenery casts a shadow. `shadowEvery`: shadows are drawn afresh in one frame out
// of this many. `ground`: how much wider than usual the ground's mesh is.
export const QUALITY_PRESETS = {
    mobile: { label: 'Mobile', maxDpr: 1.5,  minScale: 0.65, msaa: 2, shadowSize: 1024, softShadows: false, ao: false, aoSamples: 0,  bloomMips: 4, dof: false, shafts: false, foliage: 0.3,  anisotropy: 2, smallShadows: false, shadowEvery: 2, ground: 1.4 },
    low:    { label: 'Low',    maxDpr: 1.0,  minScale: 0.75, msaa: 2, shadowSize: 1024, softShadows: true,  ao: false, aoSamples: 0,  bloomMips: 4, dof: false, shafts: false, foliage: 0.35, anisotropy: 4 },
    medium: { label: 'Medium', maxDpr: 1.25, minScale: 0.8,  msaa: 2, shadowSize: 2048, softShadows: true,  ao: true,  aoSamples: 8,  bloomMips: 5, dof: false, shafts: true,  foliage: 0.65, anisotropy: 4 },
    high:   { label: 'High',   maxDpr: 1.5,  minScale: 0.8,  msaa: 4, shadowSize: 2048, softShadows: true,  ao: true,  aoSamples: 12, bloomMips: 6, dof: true,  shafts: true,  foliage: 1.0,  anisotropy: 8 },
    ultra:  { label: 'Ultra',  maxDpr: 2.0,  minScale: 0.8,  msaa: 4, shadowSize: 4096, softShadows: true,  ao: true,  aoSamples: 16, bloomMips: 6, dof: true,  shafts: true,  foliage: 1.0,  anisotropy: 16 },
};

const SCALE_STEPS = [0.65, 0.75, 0.8, 0.9, 1.0];
const AUTO_TIERS = ['low', 'medium', 'high'];

// Both attachments must accept the same sample count. Some GPUs only offer
// 4x even when asked for 2x. Keep the FXAA path on single-sample devices.
function supportedSamples(gl, colour = gl.RGBA16F) {
    if (!gl.getInternalformatParameter) return [];
    const counts = format => gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) || [];
    const depth = counts(gl.DEPTH_COMPONENT24);
    return Array.from(counts(colour)).filter(n => n >= 2 && n <= 4 && depth.includes(n)).sort((a, b) => a - b);
}

// The scene is drawn in 11, 11 and 10 bits of floating point where the graphics card can, half of what four times 16
// takes. With MSAA every sample of it goes out to memory and back in every frame, so it pays. Nothing reads the
// scene's alpha, and the film grain is coarser than the steps between two shades.
const COMPACT = { format: THREE.RGBFormat, internalFormat: 'R11F_G11F_B10F' };

export class RenderPipeline {
    constructor(canvas, { quality = 'auto' } = {}) {
        installAtmosphere();

        this.canvas = canvas;
        this.renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: false,
            alpha: false,
            stencil: false,
            depth: false,
            powerPreference: 'high-performance',
        });
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = THREE.NoToneMapping;
        this.renderer.shadowMap.enabled = true;
        this.renderer.info.autoReset = false;

        this.width = 1;
        this.height = 1;
        this.scaleIdx = SCALE_STEPS.length - 1;
        this.frame = 0;
        this.time = 0;

        // Frame-time governor
        const gl = this.renderer.getContext();
        this.sampleCounts = supportedSamples(gl);
        this.compactCounts = supportedSamples(gl, gl.R11F_G11F_B10F);
        this.autoCeiling = this.guessQuality();
        this.dynamicResolution = true;
        this.onQualityChanged = null;

        this.look = {
            exposure: 1.0,
            bloom: 0.55,
            bloomThreshold: 1.0,
            aoStrength: 0.85,
            aoRadius: 1.1,
            shafts: 0.0,
            shaftColor: new THREE.Color(0xffe2b0),
            sunDir: new THREE.Vector3(0, 1, 0),
            dofFocus: 22,
            dofRange: 60,
            dofAmount: 0.85,
            contrast: 1.06,
            saturation: 1.05,
            vignette: 0.42,
            grain: 0.018,
            shadowTint: new THREE.Color(1, 1, 1),
            highlightTint: new THREE.Color(1, 1, 1),
        };
        this.flash = 0;
        this.damagePulse = 0;

        this.qualityName = '';
        this.targets = null;
        this._sunView = new THREE.Vector3();
        this._sunUv = new THREE.Vector2(0.5, 0.5);
        this.setQuality(quality);
    }

    guessQuality() {
        // A phone's chip is named like a computer's, and draws far less: it has a setting of its own.
        if (TOUCH) return 'mobile';
        const gl = this.renderer.getContext();
        let rendererName = '';
        try {
            const ext = gl.getExtension('WEBGL_debug_renderer_info');
            if (ext) rendererName = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
        } catch (err) {
            rendererName = '';
        }
        const r = rendererName.toLowerCase();
        if (/swiftshader|llvmpipe|software/.test(r)) return 'low';
        if (/intel(?!.*arc)|mali|adreno [1-5]|powervr/.test(r)) return 'medium';
        return 'high';
    }

    get quality() {
        return QUALITY_PRESETS[this.qualityName];
    }

    setQuality(name) {
        this.autoQuality = name === 'auto';
        this.probeBackoff = 5;
        this.lastProbe = false;
        this.before = null;       // the last step down: how long a frame took before it, how many pixels, and at what setting
        this.pace = 0;            // a frame time that no smaller picture has made any shorter
        this.applyQuality(this.autoQuality ? this.autoCeiling : (Object.hasOwn(QUALITY_PRESETS, name) ? name : 'high'));
    }

    applyQuality(name, scaleIdx = SCALE_STEPS.length - 1) {
        const tierChanged = name !== this.qualityName;
        const scaleChanged = scaleIdx !== this.scaleIdx;
        this.frameAvg = 16.7;
        this.sinceScaleChange = 0;
        this.fastTime = this.slowTime = 0;
        this.scaleIdx = scaleIdx;
        if (!tierChanged) {
            if (scaleChanged) this.allocateTargets();
            return;
        }
        this.qualityName = name;
        const q = QUALITY_PRESETS[name];
        this.renderer.shadowMap.type = q.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
        this.renderer.shadowMap.needsUpdate = true;
        this.buildPasses();
        // A tier change can also change the canvas pixel ratio.
        this.setSize(this.width, this.height);
        if (this.onQualityChanged) this.onQualityChanged(q, name);
    }

    buildPasses() {
        for (const pass of [this.aoPass, this.aoBlurPass, this.downPass, this.prefilterPass, this.upPass,
            this.shaftMaskPass, this.shaftBlurPass, this.compositePass, this.outlinePass, this.presentPass]) pass?.dispose();
        const q = this.quality;
        const tex = { value: null };
        const depthUniforms = () => ({
            tDepth: { value: null },
            uNearFar: { value: new THREE.Vector2(0.2, 300) },
            uProj: { value: new THREE.Vector4(1, 1, 1, 1) },
        });

        this.aoPass = q.ao
            ? new FullscreenPass(AO_FRAG, {
                ...depthUniforms(),
                uTexel: { value: new THREE.Vector2() },
                uRadius: { value: 1.1 },
                uIntensity: { value: 1.0 },
                uFrame: { value: 0 },
            }, { AO_SAMPLES: q.aoSamples })
            : null;
        this.aoBlurPass = q.ao
            ? new FullscreenPass(AO_BLUR_FRAG, { ...depthUniforms(), tAO: { value: null }, uDir: { value: new THREE.Vector2() } })
            : null;

        this.downPass = new FullscreenPass(DOWNSAMPLE_FRAG, {
            tSource: { ...tex }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1 }, uKnee: { value: 0.5 },
        });
        this.prefilterPass = new FullscreenPass(DOWNSAMPLE_FRAG, {
            tSource: { ...tex }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1 }, uKnee: { value: 0.5 },
        }, { PREFILTER: 1 });
        this.upPass = new FullscreenPass(UPSAMPLE_FRAG, {
            tSource: { ...tex }, tBase: { ...tex }, uTexel: { value: new THREE.Vector2() }, uSpread: { value: 1.0 },
        });

        this.shaftMaskPass = q.shafts
            ? new FullscreenPass(SHAFT_MASK_FRAG, {
                tScene: { ...tex }, tDepth: { ...tex }, uSunUv: { value: new THREE.Vector2() }, uAspect: { value: 1 },
            })
            : null;
        this.shaftBlurPass = q.shafts
            ? new FullscreenPass(SHAFT_BLUR_FRAG, {
                tSource: { ...tex }, uSunUv: { value: new THREE.Vector2() }, uDensity: { value: 0.9 }, uDecay: { value: 0.955 },
            }, { SHAFT_SAMPLES: 28 })
            : null;

        const defines = {};
        if (q.ao) defines.USE_AO = 1;
        if (q.dof) defines.USE_DOF = 1;
        if (q.shafts) defines.USE_SHAFTS = 1;
        this.compositePass = new FullscreenPass(COMPOSITE_FRAG, {
            ...depthUniforms(),
            tScene: { ...tex },
            tBloom: { ...tex },
            tAO: { ...tex },
            tBlurNear: { ...tex },
            tBlurFar: { ...tex },
            tShafts: { ...tex },
            uExposure: { value: 1 },
            uBloom: { value: 0.5 },
            uAOStrength: { value: 0.8 },
            uShafts: { value: 0 },
            uShaftColor: { value: new THREE.Color(1, 1, 1) },
            uDof: { value: new THREE.Vector3(22, 60, 0.85) },
            uGrade: { value: new THREE.Vector3(1.05, 1.05, 0.4) },
            uShadowTint: { value: new THREE.Color(1, 1, 1) },
            uHighlightTint: { value: new THREE.Color(1, 1, 1) },
            uFlash: { value: 0 },
            uDamage: { value: 0 },
            uTime: { value: 0 },
            uResolution: { value: new THREE.Vector2() },
        }, defines);

        this.outlinePass = new FullscreenPass(OUTLINE_FRAG, {
            ...depthUniforms(), tSource: { ...tex }, uTexel: { value: new THREE.Vector2() }, uEverywhere: { value: 0 },
        });
        this.presentPass = new FullscreenPass(PRESENT_FRAG, {
            tSource: { ...tex }, uTexel: { value: new THREE.Vector2() }, uSharpen: { value: 0 }, uGrain: { value: 0 }, uTime: { value: 0 },
        });
    }

    /** Pixels drawn for each CSS pixel, before dynamic resolution. */
    get pixelRatio() {
        return Math.min(window.devicePixelRatio || 1, this.quality.maxDpr);
    }

    /**
     * Pixels shown for each CSS pixel. A graphics card that runs High can also afford to draw the last pass at
     * the screen's full resolution, whatever the tier; a weaker one leaves the stretch to the browser.
     */
    get screenRatio() {
        return this.autoCeiling === 'high' ? Math.min(window.devicePixelRatio || 1, 2) : this.pixelRatio;
    }

    get renderScale() {
        return SCALE_STEPS[this.scaleIdx];
    }

    setSize(width, height) {
        this.width = Math.max(1, Math.floor(width));
        this.height = Math.max(1, Math.floor(height));
        this.renderer.setPixelRatio(this.screenRatio);
        this.renderer.setSize(this.width, this.height, false);
        this.allocateTargets();
    }

    disposeTargets() {
        if (!this.targets) return;
        const t = this.targets;
        for (const rt of [t.scene, t.aoA, t.aoB, t.half, t.quarter, t.shaftA, t.shaftB, t.ldr, t.smooth, ...t.bloom]) {
            if (rt) rt.dispose();
        }
        this.targets = null;
    }

    allocateTargets() {
        if (!this.width || !this.height) return;
        this.disposeTargets();
        const q = this.quality;
        const pr = this.pixelRatio * this.renderScale;
        // Rounded down, as the canvas is: at full resolution one pixel drawn is one pixel shown.
        const w = Math.max(2, Math.floor(this.width * pr));
        const h = Math.max(2, Math.floor(this.height * pr));
        const hdr = (tw, th, opts = {}) => new THREE.WebGLRenderTarget(Math.max(1, tw), Math.max(1, th), {
            type: THREE.HalfFloatType,
            format: THREE.RGBAFormat,
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            depthBuffer: false,
            ...opts,
        });

        const depthTexture = new THREE.DepthTexture(w, h);
        depthTexture.type = THREE.UnsignedIntType;
        depthTexture.minFilter = THREE.NearestFilter;
        depthTexture.magFilter = THREE.NearestFilter;
        // Software renderers need the single-sample fallback on Low.
        const softwareLow = this.autoCeiling === 'low' && this.qualityName === 'low';
        const samples = softwareLow ? 0 : (this.sampleCounts.find(n => n >= q.msaa) ?? this.sampleCounts.at(-1) ?? 0);
        const scene = hdr(w, h, { depthBuffer: true, depthTexture, samples, ...(this.compactCounts?.includes(samples) ? COMPACT : {}) });

        const hw = Math.ceil(w / 2);
        const hh = Math.ceil(h / 2);
        const ldrOpts = { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };

        const bloom = [];
        let bw = hw;
        let bh = hh;
        for (let i = 0; i < q.bloomMips; i++) {
            bloom.push(hdr(bw, bh));
            bw = Math.ceil(bw / 2);
            bh = Math.ceil(bh / 2);
            if (bw < 4 || bh < 4) break;
        }

        this.targets = {
            w,
            h,
            scene,
            aoA: q.ao ? new THREE.WebGLRenderTarget(hw, hh, ldrOpts) : null,
            aoB: q.ao ? new THREE.WebGLRenderTarget(hw, hh, ldrOpts) : null,
            half: hdr(hw, hh),
            quarter: q.dof ? hdr(Math.ceil(hw / 2), Math.ceil(hh / 2)) : null,
            shaftA: q.shafts ? hdr(Math.ceil(w / 4), Math.ceil(h / 4)) : null,
            shaftB: q.shafts ? hdr(Math.ceil(w / 4), Math.ceil(h / 4)) : null,
            bloom,
            ldr: new THREE.WebGLRenderTarget(w, h, ldrOpts),
            smooth: new THREE.WebGLRenderTarget(w, h, ldrOpts),
        };
    }

    /** Whole-frame flash, used for lightning and heavy magic. */
    addFlash(amount) {
        this.flash = Math.max(this.flash, amount);
    }

    addDamagePulse(amount) {
        this.damagePulse = Math.min(1, Math.max(this.damagePulse, amount));
    }

    /**
     * Frame-time governor: lower resolution when slow, probe upward when there is headroom.
     *
     * Frames can be slow for a reason that has nothing to do with the picture: on a low battery Chrome's Energy Saver
     * holds every page to 30 a second. A step down that leaves them exactly as slow is therefore taken back, and not
     * tried again for as long as that is the pace.
     */
    governFrameTime(dt) {
        // Loading a level, returning from another tab and a paused redraw are
        // not samples of gameplay performance.
        if (!this.dynamicResolution || document.hidden || dt <= 0 || dt > 0.25) return;
        this.sinceScaleChange += dt;
        if (this.sinceScaleChange < 0.75) return;
        const ms = Math.min(80, dt * 1000);
        this.frameAvg += (ms - this.frameAvg) * 0.08;

        if (this.frameAvg > 22) {
            this.slowTime += dt;
            this.fastTime = 0;
        } else {
            this.slowTime = Math.max(0, this.slowTime - dt);
            this.fastTime = this.frameAvg < 18.6 ? this.fastTime + dt : Math.max(0, this.fastTime - dt);
            if (this.fastTime > 1) this.pace = 0;
        }

        const tier = AUTO_TIERS.indexOf(this.qualityName);
        if (this.slowTime > 1.25) {
            const asSlowAs = (was) => was < 70 && Math.abs(this.frameAvg / was - 1) < 0.04;
            if (this.pace && asSlowAs(this.pace)) {
                this.slowTime = 0;
                return;
            }
            this.pace = 0;
            const area = this.targets.w * this.targets.h;
            const was = this.before;
            if (was && this.sinceScaleChange < 4 && area < was.area * 0.85 && asSlowAs(was.ms)) {
                if (this.autoQuality && tier > 0 && this.qualityName === was.name) {
                    // A whole tier less is the last thing that might help.
                    this.applyQuality(AUTO_TIERS[tier - 1]);
                } else {
                    this.pace = was.ms;
                    this.before = null;
                    this.applyQuality(was.name, was.scaleIdx);
                }
                return;
            }
            this.before = { ms: this.frameAvg, area, name: this.qualityName, scaleIdx: this.scaleIdx };
            // Delay the next attempt only if the last increase proved too expensive.
            if (this.lastProbe && this.sinceScaleChange < 5) this.probeBackoff = Math.min(30, this.probeBackoff * 2);
            this.lastProbe = false;
            if (SCALE_STEPS[this.scaleIdx - 1] >= this.quality.minScale) {
                this.applyQuality(this.qualityName, this.scaleIdx - 1);
            } else if (this.autoQuality && tier > 0) {
                this.applyQuality(AUTO_TIERS[tier - 1]);
            }
        } else if (this.fastTime > this.probeBackoff) {
            if (this.lastProbe) this.probeBackoff = 5;
            this.lastProbe = true;
            if (this.scaleIdx < SCALE_STEPS.length - 1) {
                this.applyQuality(this.qualityName, this.scaleIdx + 1);
            } else if (this.autoQuality && tier < AUTO_TIERS.indexOf(this.autoCeiling)) {
                // Bring effects back at a similar pixel count before raising resolution.
                const next = AUTO_TIERS[tier + 1];
                this.applyQuality(next, SCALE_STEPS.indexOf(QUALITY_PRESETS[next].minScale));
            }
        }
    }

    render(scene, camera, dt = 0.016, frameTime = dt) {
        if (!this.targets) this.setSize(this.canvas.clientWidth || window.innerWidth, this.canvas.clientHeight || window.innerHeight);
        this.governFrameTime(frameTime);
        this.frame++;
        this.time += dt;
        this.flash = Math.max(0, this.flash - dt * 3.2);
        this.damagePulse = Math.max(0, this.damagePulse - dt * 1.6);

        const r = this.renderer;
        const t = this.targets;
        const q = this.quality;
        const look = this.look;
        r.info.reset();

        // 1. Scene
        r.shadowMap.autoUpdate = !(q.shadowEvery > 1);
        if (!r.shadowMap.autoUpdate && this.frame % q.shadowEvery === 0) r.shadowMap.needsUpdate = true;
        r.setRenderTarget(t.scene);
        r.render(scene, camera);

        const nearFar = [camera.near, camera.far];
        const pe = camera.projectionMatrix.elements;
        const setDepth = (pass) => {
            pass.uniforms.tDepth.value = t.scene.depthTexture;
            pass.uniforms.uNearFar.value.set(nearFar[0], nearFar[1]);
            pass.uniforms.uProj.value.set(1 / pe[0], 1 / pe[5], t.w, t.h);
        };

        // 2. Ambient occlusion
        if (q.ao) {
            setDepth(this.aoPass);
            this.aoPass.uniforms.uTexel.value.set(1 / t.aoA.width, 1 / t.aoA.height);
            this.aoPass.uniforms.uRadius.value = look.aoRadius;
            this.aoPass.uniforms.uIntensity.value = 1.15;
            this.aoPass.uniforms.uFrame.value = this.frame % 8;
            this.aoPass.render(r, t.aoA);
            setDepth(this.aoBlurPass);
            this.aoBlurPass.uniforms.tAO.value = t.aoA.texture;
            this.aoBlurPass.uniforms.uDir.value.set(1 / t.aoA.width, 0);
            this.aoBlurPass.render(r, t.aoB);
            this.aoBlurPass.uniforms.tAO.value = t.aoB.texture;
            this.aoBlurPass.uniforms.uDir.value.set(0, 1 / t.aoA.height);
            this.aoBlurPass.render(r, t.aoA);
        }

        // 3. Unthresholded blur levels (depth of field) + bloom chain
        this.downPass.uniforms.tSource.value = t.scene.texture;
        this.downPass.uniforms.uTexel.value.set(1 / t.w, 1 / t.h);
        this.downPass.render(r, t.half);
        if (t.quarter) {
            this.downPass.uniforms.tSource.value = t.half.texture;
            this.downPass.uniforms.uTexel.value.set(1 / t.half.width, 1 / t.half.height);
            this.downPass.render(r, t.quarter);
        }

        const bloom = t.bloom;
        this.prefilterPass.uniforms.tSource.value = t.half.texture;
        this.prefilterPass.uniforms.uTexel.value.set(0.5 / t.half.width, 0.5 / t.half.height);
        this.prefilterPass.uniforms.uThreshold.value = look.bloomThreshold;
        this.prefilterPass.uniforms.uKnee.value = look.bloomThreshold * 0.6;
        this.prefilterPass.render(r, bloom[0]);
        for (let i = 1; i < bloom.length; i++) {
            this.downPass.uniforms.tSource.value = bloom[i - 1].texture;
            this.downPass.uniforms.uTexel.value.set(1 / bloom[i - 1].width, 1 / bloom[i - 1].height);
            this.downPass.render(r, bloom[i]);
        }
        // Upsample in place: each mip accumulates the blurred mip below it.
        const prevAutoClear = r.autoClear;
        r.autoClear = false;
        this.upPass.material.blending = THREE.AdditiveBlending;
        this.upPass.material.transparent = true;
        for (let i = bloom.length - 1; i > 0; i--) {
            this.upPass.uniforms.tSource.value = bloom[i].texture;
            this.upPass.uniforms.tBase.value = null;
            this.upPass.uniforms.uTexel.value.set(1 / bloom[i].width, 1 / bloom[i].height);
            this.upPass.uniforms.uSpread.value = 1.0;
            this.upPass.render(r, bloom[i - 1]);
        }
        r.autoClear = prevAutoClear;

        // 4. Light shafts
        let shaftAmount = 0;
        if (q.shafts && look.shafts > 0.001) {
            this._sunView.copy(look.sunDir).transformDirection(camera.matrixWorldInverse);
            if (this._sunView.z < -0.05) {
                const sx = (this._sunView.x / -this._sunView.z) * pe[0];
                const sy = (this._sunView.y / -this._sunView.z) * pe[5];
                this._sunUv.set(sx * 0.5 + 0.5, sy * 0.5 + 0.5);
                const offscreen = Math.max(Math.abs(sx), Math.abs(sy));
                shaftAmount = look.shafts * THREE.MathUtils.clamp(2.2 - offscreen, 0, 1);
            }
            if (shaftAmount > 0.001) {
                this.shaftMaskPass.uniforms.tScene.value = t.half.texture;
                this.shaftMaskPass.uniforms.tDepth.value = t.scene.depthTexture;
                this.shaftMaskPass.uniforms.uSunUv.value.copy(this._sunUv);
                this.shaftMaskPass.uniforms.uAspect.value = t.w / t.h;
                this.shaftMaskPass.render(r, t.shaftA);
                this.shaftBlurPass.uniforms.tSource.value = t.shaftA.texture;
                this.shaftBlurPass.uniforms.uSunUv.value.copy(this._sunUv);
                this.shaftBlurPass.render(r, t.shaftB);
                // Smooth the jittered radial samples so no dither pattern survives.
                this.downPass.uniforms.tSource.value = t.shaftB.texture;
                this.downPass.uniforms.uTexel.value.set(1 / t.shaftB.width, 1 / t.shaftB.height);
                this.downPass.render(r, t.shaftA);
            }
        }

        // 5. Composite
        const c = this.compositePass;
        setDepth(c);
        c.uniforms.tScene.value = t.scene.texture;
        c.uniforms.tBloom.value = bloom[0].texture;
        c.uniforms.tAO.value = t.aoA ? t.aoA.texture : null;
        c.uniforms.tBlurNear.value = t.half.texture;
        c.uniforms.tBlurFar.value = t.quarter ? t.quarter.texture : t.half.texture;
        c.uniforms.tShafts.value = t.shaftA ? t.shaftA.texture : null;
        c.uniforms.uExposure.value = look.exposure;
        c.uniforms.uBloom.value = look.bloom;
        c.uniforms.uAOStrength.value = look.aoStrength;
        c.uniforms.uShafts.value = shaftAmount;
        c.uniforms.uShaftColor.value.copy(look.shaftColor);
        c.uniforms.uDof.value.set(look.dofFocus, look.dofRange, look.dofAmount);
        c.uniforms.uGrade.value.set(look.contrast, look.saturation, look.vignette);
        c.uniforms.uShadowTint.value.copy(look.shadowTint);
        c.uniforms.uHighlightTint.value.copy(look.highlightTint);
        c.uniforms.uFlash.value = this.flash;
        c.uniforms.uDamage.value = this.damagePulse * 0.55;
        c.uniforms.uTime.value = this.time;
        c.uniforms.uResolution.value.set(t.w, t.h);
        c.render(r, t.ldr);

        // 6. Smooth the outlines. Without MSAA every edge needs it. With MSAA the rest keeps its detail if the picture
        // is about to be enlarged; if not, half of it calms fine detail and the faces lose nothing.
        const share = t.w / this.canvas.width;
        const o = this.outlinePass;
        setDepth(o);
        o.uniforms.tSource.value = t.ldr.texture;
        o.uniforms.uTexel.value.set(1 / t.w, 1 / t.h);
        o.uniforms.uEverywhere.value = !t.scene.samples ? 1 : share < 1 ? 0 : 0.5;
        o.render(r, t.smooth);

        // 7. Present. An enlarged picture is sharpened: at screen size not at all, and past 0.4 the outlines only
        // shimmer more. Grain is one screen pixel wide; finer than the picture under it, it would look too strong.
        const p = this.presentPass;
        p.uniforms.tSource.value = t.smooth.texture;
        p.uniforms.uTexel.value.set(1 / t.w, 1 / t.h);
        p.uniforms.uSharpen.value = THREE.MathUtils.clamp((1 - share) * 1.6, 0, 0.4);
        p.uniforms.uGrain.value = look.grain * Math.min(1, share);
        p.uniforms.uTime.value = this.time;
        p.render(r, null);
    }

    /** Compile every material up front so the first frame of a stage does not hitch. */
    async warmUp(scene, camera) {
        const r = this.renderer;
        try {
            // A program depends on what it draws into, so compile for the target the scene is drawn to.
            const was = r.getRenderTarget();
            if (this.targets) r.setRenderTarget(this.targets.scene);
            try {
                r.compile(scene, camera);
            } finally {
                r.setRenderTarget(was);
            }
            // The driver links in the background, and may put it off until a program is first used: wait for
            // each one, then use it. (Not compileAsync, which never answers if a material is disposed meanwhile.)
            const pause = (ms) => new Promise((done) => setTimeout(done, ms));
            const limit = performance.now() + 6000;
            let since = performance.now();
            for (const program of [...r.info.programs]) {
                while (program.isReady && !program.isReady() && performance.now() < limit) {
                    await pause(8);
                    since = performance.now();
                }
                if (program.usedTimes > 0) program.getUniforms();
                if (performance.now() - since < 40) continue;
                await pause(0);
                since = performance.now();
            }
            // Shadows have shaders of their own, one for each kind of thing that casts them, and only a real
            // frame builds those. This one goes into the scene's target and is never shown.
            if (this.targets) {
                const shown = r.getRenderTarget();
                r.setRenderTarget(this.targets.scene);
                r.shadowMap.needsUpdate = true;
                try {
                    r.render(scene, camera);
                } finally {
                    r.setRenderTarget(shown);
                }
            }
        } catch (err) {
            console.warn('Shader warm-up skipped:', err);
        }
    }

    stats() {
        const info = this.renderer.info;
        return {
            quality: this.qualityName,
            scale: this.renderScale,
            samples: this.targets?.scene.samples ?? 0,
            pixels: this.targets ? `${this.targets.w}x${this.targets.h}` : '',
            shown: `${this.canvas.width}x${this.canvas.height}`,
            native: this.canvas.width >= Math.floor(this.width * (window.devicePixelRatio || 1)),
            frameMs: Number(this.frameAvg.toFixed(2)),
            calls: info.render.calls,
            triangles: info.render.triangles,
            textures: info.memory.textures,
            geometries: info.memory.geometries,
        };
    }
}
