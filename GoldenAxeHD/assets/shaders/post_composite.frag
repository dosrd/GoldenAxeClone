#version 330 core

in vec2 vUv;
out vec4 FragColor;

uniform sampler2D uSceneTex;
uniform sampler2D uBloomTex;
uniform int uQualityMode;      // 0 = HD-2D Modern, 1 = Crisp HD-2D, 2 = Classic Retro
uniform float uBloomEnabled;
uniform float uBloomStrength;
uniform vec3 uFogTint;
uniform float uFogAmount;
uniform float uVignetteStrength;
uniform float uTime;

// Radial shockwave on magic casts / boss slams
uniform vec2 uShockCenter;     // normalized UV 0..1
uniform float uShockTime;      // 0..1 progress, <0 disabled

// ACES Filmic Tone Mapping for rich, cinematic HDR color rolloff
vec3 acesFilm(vec3 x) {
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
    vec2 uv = vUv;

    // Optional radial shockwave distortion
    if (uShockTime > 0.0 && uShockTime < 1.0 && uQualityMode != 2) {
        vec2 dir = uv - uShockCenter;
        float dist = length(dir);
        float radius = uShockTime * 0.85;
        float diff = dist - radius;
        if (abs(diff) < 0.08 && dist > 0.001) {
            float wave = cos((diff / 0.08) * 1.5707963);
            float strength = (1.0 - uShockTime) * 0.018 * wave * wave;
            uv += normalize(dir) * strength;
        }
    }

    vec3 sceneCol = texture(uSceneTex, uv).rgb;

    if (uQualityMode == 2) {
        FragColor = vec4(clamp(sceneCol, 0.0, 1.0), 1.0);
        return;
    }

    if (uBloomEnabled > 0.5) {
        vec3 bloom = texture(uBloomTex, uv).rgb;
        sceneCol += bloom * uBloomStrength;
    }

    // Subtle atmospheric depth haze near top of horizon
    if (uFogAmount > 0.001) {
        float horizon = smoothstep(0.55, 1.0, uv.y) * uFogAmount;
        sceneCol = mix(sceneCol, uFogTint, horizon * 0.35);
    }

    // Filmic HDR tone mapping + crisp slight contrast curve
    vec3 mapped = acesFilm(sceneCol * 1.06);

    // Subtle cinematic vignette
    vec2 vigPos = uv * 2.0 - 1.0;
    float vig = 1.0 - dot(vigPos, vigPos) * uVignetteStrength;
    mapped *= clamp(vig, 0.65, 1.0);

    FragColor = vec4(mapped, 1.0);
}
