import * as THREE from 'three';

/**
 * Procedural sky: atmosphere gradient, sun and moon, drifting volumetric-looking
 * cloud layer and stars. The same sky is baked into a prefiltered environment
 * map so armour and blades reflect the actual sky of the stage they are in.
 */

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
    vDir = position;
    vec4 p = projectionMatrix * mat4( mat3( viewMatrix ) ) * vec4( position, 1.0 );
    gl_Position = p.xyww; // pinned to the far plane
}`;

const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunDisc;
uniform float uSunGlow;
uniform float uHorizonGlow;
uniform vec3 uMoonDir;
uniform float uMoon;
uniform float uStars;
uniform vec3 uCloudLit;
uniform vec3 uCloudDark;
uniform float uCloudCover;
uniform float uCloudScale;
uniform float uTime;
uniform float uFlash;

float hash21( vec2 p ) {
    vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
    p3 += dot( p3, p3.yzx + 33.33 );
    return fract( ( p3.x + p3.y ) * p3.z );
}
float noise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    vec2 u = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( hash21( i ), hash21( i + vec2( 1.0, 0.0 ) ), u.x ),
                mix( hash21( i + vec2( 0.0, 1.0 ) ), hash21( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
float fbm( vec2 p ) {
    float v = 0.0;
    float a = 0.5;
    mat2 m = mat2( 1.6, 1.2, -1.2, 1.6 );
    for ( int i = 0; i < 5; i++ ) {
        v += a * noise( p );
        p = m * p;
        a *= 0.5;
    }
    return v;
}

void main() {
    vec3 dir = normalize( vDir );
    float h = dir.y;

    vec3 sky = mix( uHorizon, uZenith, pow( clamp( h, 0.0, 1.0 ), 0.48 ) );
    sky = mix( sky, uGround, smoothstep( 0.0, -0.22, h ) );

    float sd = max( dot( dir, uSunDir ), 0.0 );
    vec2 dxz = normalize( dir.xz + 1e-5 );
    vec2 sxz = normalize( uSunDir.xz + 1e-5 );
    float az = max( dot( dxz, sxz ), 0.0 );
    sky += uSunColor * pow( az, 3.0 ) * exp( - abs( h ) * 5.5 ) * uHorizonGlow;
    sky += uSunColor * ( pow( sd, 24.0 ) * 0.30 + pow( sd, 4.0 ) * 0.10 ) * uSunGlow;

    // Stars and moon sit behind the clouds.
    if ( uStars > 0.0 && h > 0.0 ) {
        vec2 sp = dir.xz / ( h + 0.35 ) * 140.0;
        vec2 cell = floor( sp );
        float rnd = hash21( cell );
        vec2 off = vec2( hash21( cell + 7.1 ), hash21( cell + 3.7 ) ) - 0.5;
        float d = length( fract( sp ) - 0.5 - off * 0.7 );
        float twinkle = 0.7 + 0.3 * sin( uTime * ( 1.0 + rnd * 3.0 ) + rnd * 40.0 );
        sky += vec3( 0.85, 0.9, 1.0 ) * step( 0.93, rnd ) * smoothstep( 0.09, 0.0, d ) * twinkle * uStars * smoothstep( 0.0, 0.25, h );
    }
    if ( uMoon > 0.0 ) {
        float md = dot( dir, uMoonDir );
        sky += vec3( 0.80, 0.86, 1.0 ) * ( smoothstep( 0.9990, 0.9994, md ) * 2.2 + pow( max( md, 0.0 ), 60.0 ) * 0.22 ) * uMoon;
    }

    // Cloud layer projected onto a dome, lit from the sun side.
    if ( uCloudCover > 0.0 && h > -0.02 ) {
        vec2 cp = dir.xz / ( h + 0.16 ) * uCloudScale;
        vec2 wind = vec2( uTime * 0.012, uTime * 0.004 );
        float base = fbm( cp + wind );
        float detail = fbm( cp * 2.7 - wind * 1.6 );
        float dens = smoothstep( 1.0 - uCloudCover, 1.0 - uCloudCover + 0.42, base * 0.78 + detail * 0.32 );
        float lightSide = fbm( cp + sxz * 0.22 + wind );
        float shade = clamp( 0.5 + ( base - lightSide ) * 2.6, 0.0, 1.0 );
        vec3 cloud = mix( uCloudDark, uCloudLit, shade );
        cloud += uSunColor * pow( sd, 10.0 ) * 0.55 * ( 1.0 - dens * 0.6 );
        cloud += vec3( 0.8, 0.88, 1.0 ) * uFlash * 2.5;
        float fade = smoothstep( -0.02, 0.16, h );
        sky = mix( sky, cloud, dens * fade * 0.94 );
    }

    sky += uSunColor * pow( sd, 900.0 ) * uSunDisc;
    sky += vec3( 0.55, 0.65, 1.0 ) * uFlash * 0.55;
    gl_FragColor = vec4( max( sky, vec3( 0.0 ) ), 1.0 );
}`;

export class SkyDome {
    constructor() {
        this.uniforms = {
            uZenith: { value: new THREE.Color(0x2c5f9e) },
            uHorizon: { value: new THREE.Color(0xb9cfe0) },
            uGround: { value: new THREE.Color(0x6b6558) },
            uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.8).normalize() },
            uSunColor: { value: new THREE.Color(0xfff0d0) },
            uSunDisc: { value: 30 },
            uSunGlow: { value: 1 },
            uHorizonGlow: { value: 0.3 },
            uMoonDir: { value: new THREE.Vector3(-0.4, 0.5, -0.76).normalize() },
            uMoon: { value: 0 },
            uStars: { value: 0 },
            uCloudLit: { value: new THREE.Color(0xffffff) },
            uCloudDark: { value: new THREE.Color(0x8a94a4) },
            uCloudCover: { value: 0.45 },
            uCloudScale: { value: 1.1 },
            uTime: { value: 0 },
            uFlash: { value: 0 },
        };
        this.material = new THREE.ShaderMaterial({
            vertexShader: SKY_VERT,
            fragmentShader: SKY_FRAG,
            uniforms: this.uniforms,
            side: THREE.BackSide,
            depthWrite: false,
            depthTest: true,
            fog: false,
            toneMapped: false,
        });
        this.material.onBeforeCompile = () => {};
        this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), this.material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = -1000;
        this.mesh.matrixAutoUpdate = false;
        this.envTarget = null;
        this.bakeScene = new THREE.Scene();
    }

    /**
     * @param {object} s sky description, colours as hex numbers
     */
    configure(s) {
        const u = this.uniforms;
        u.uZenith.value.setHex(s.zenith);
        u.uHorizon.value.setHex(s.horizon);
        u.uGround.value.setHex(s.ground ?? s.horizon);
        u.uSunDir.value.copy(s.sunDir).normalize();
        u.uSunColor.value.setHex(s.sunColor).multiplyScalar(s.sunStrength ?? 1);
        u.uSunDisc.value = s.sunDisc ?? 30;
        u.uSunGlow.value = s.sunGlow ?? 1;
        u.uHorizonGlow.value = s.horizonGlow ?? 0.3;
        u.uMoon.value = s.moon ?? 0;
        if (s.moonDir) u.uMoonDir.value.copy(s.moonDir).normalize();
        u.uStars.value = s.stars ?? 0;
        u.uCloudLit.value.setHex(s.cloudLit ?? 0xffffff);
        u.uCloudDark.value.setHex(s.cloudDark ?? 0x8a94a4);
        u.uCloudCover.value = s.cloudCover ?? 0.4;
        u.uCloudScale.value = s.cloudScale ?? 1.1;
    }

    /** Bake the current sky into the scene's image-based lighting. */
    bakeEnvironment(renderer, scene) {
        const u = this.uniforms;
        const disc = u.uSunDisc.value;
        const flash = u.uFlash.value;
        u.uSunDisc.value = Math.min(disc, 4); // keep the sun from blowing out reflections
        u.uFlash.value = 0;

        const parent = this.mesh.parent;
        this.bakeScene.add(this.mesh);
        const pmrem = new THREE.PMREMGenerator(renderer);
        const target = pmrem.fromScene(this.bakeScene, 0.012);
        pmrem.dispose();
        this.bakeScene.remove(this.mesh);
        if (parent) parent.add(this.mesh);

        u.uSunDisc.value = disc;
        u.uFlash.value = flash;

        if (this.envTarget) this.envTarget.dispose();
        this.envTarget = target;
        scene.environment = target.texture;
    }

    update(dt, flash = 0) {
        this.uniforms.uTime.value += dt;
        this.uniforms.uFlash.value = flash;
    }
}
