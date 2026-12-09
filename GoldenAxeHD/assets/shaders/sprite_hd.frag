#version 330 core

in vec2 vUv;
in vec4 vColor;
in vec4 vUvBounds;
in vec2 vScreenPos;

out vec4 FragColor;

uniform sampler2D uTexture;
uniform vec2 uTexSize;
uniform int uQualityMode;      // 0 = HD-2D Modern, 1 = Crisp HD-2D, 2 = Classic Retro
uniform float uNativeHD;       // 1.0 = true high-res painted texture (pure GL_LINEAR)
uniform float uLit;            // 1.0 = lit world/actors, 0.0 = unlit HUD/UI
uniform float uEmissive;       // > 0 boosts HDR output for bloom
uniform float uNormalStrength; // procedural bump intensity
uniform float uIsSprite;       // 1.0 = character/actor (gets rim light), 0.0 = background
uniform vec4 uFlashColor;      // rgb = flash color, a = flash amount (0..1)
uniform float uAdditive;       // 1.0 = additive glow sprite

// Dynamic Lighting
uniform vec3 uAmbientColor;
uniform vec3 uSunDir;          // normalized direction to sun (x, y, z>0)
uniform vec3 uSunColor;
uniform int uLightCount;
uniform vec4 uLightPosRadius[32];      // xy = virtual canvas pos, z = radius, w = height
uniform vec4 uLightColorIntensity[32]; // rgb = color, w = intensity

vec2 clampUv(vec2 uv) {
    vec2 halfTexel = 0.5 / uTexSize;
    return clamp(uv, vUvBounds.xy + halfTexel, vUvBounds.zw - halfTexel);
}

// Sharp anti-aliased pixel-art sampling (removes shimmer while keeping crisp edges)
vec4 sampleCrispHD(vec2 uv) {
    vec2 texel = uv * uTexSize;
    vec2 seam = floor(texel + 0.5);
    vec2 dudv = fwidth(texel);
    texel = seam + clamp((texel - seam) / max(dudv, vec2(0.001)), -0.5, 0.5);
    return texture(uTexture, clampUv(texel / uTexSize));
}

// Edge-directed smooth HD upscaling (reduces stair-stepping on diagonal silhouettes & terrain)
vec4 sampleModernHD(vec2 uv) {
    vec2 px = 1.0 / uTexSize;
    vec2 texelPos = uv * uTexSize - 0.5;
    vec2 f = fract(texelPos);
    vec2 base = (floor(texelPos) + 0.5) * px;

    vec4 c00 = texture(uTexture, clampUv(base));
    vec4 c10 = texture(uTexture, clampUv(base + vec2(px.x, 0.0)));
    vec4 c01 = texture(uTexture, clampUv(base + vec2(0.0, px.y)));
    vec4 c11 = texture(uTexture, clampUv(base + px));

    // Preserve hard alpha silhouettes while smoothly blending interior shading
    float diag1 = length(c00.rgb - c11.rgb) + abs(c00.a - c11.a) * 2.0;
    float diag2 = length(c10.rgb - c01.rgb) + abs(c10.a - c01.a) * 2.0;

    // Smooth S-curve weight tightened near high-contrast edges
    vec2 sf = smoothstep(0.15, 0.85, f);
    vec4 top = mix(c00, c10, sf.x);
    vec4 bot = mix(c01, c11, sf.x);
    vec4 smoothCol = mix(top, bot, sf.y);

    // Subtle edge-directed diagonal sharpening for cleaner diagonal sword/armor edges
    vec4 diagCol = (diag1 < diag2) ? mix(c00, c11, (sf.x + sf.y) * 0.5)
                                   : mix(c10, c01, (1.0 - sf.x + sf.y) * 0.5);
    float edgeFactor = clamp(abs(diag1 - diag2) * 1.4, 0.0, 0.45);
    vec4 res = mix(smoothCol, diagCol, edgeFactor);

    // Keep silhouette edges crisp against transparency
    if (res.a < 0.05) discard;
    if (uIsSprite > 0.5) {
        res.a = smoothstep(0.28, 0.62, res.a);
    }
    return res;
}

float luma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
}

// Procedural normal map via Sobel gradient of luminance + alpha edge bevel
vec3 computeProceduralNormal(vec2 uv) {
    vec2 px = 1.0 / uTexSize;
    vec4 sL = texture(uTexture, clampUv(uv + vec2(-px.x, 0.0)));
    vec4 sR = texture(uTexture, clampUv(uv + vec2( px.x, 0.0)));
    vec4 sU = texture(uTexture, clampUv(uv + vec2(0.0, -px.y)));
    vec4 sD = texture(uTexture, clampUv(uv + vec2(0.0,  px.y)));

    float hL = luma(sL.rgb) * sL.a;
    float hR = luma(sR.rgb) * sR.a;
    float hU = luma(sU.rgb) * sU.a;
    float hD = luma(sD.rgb) * sD.a;

    float dx = (hL - hR) * uNormalStrength;
    float dy = (hU - hD) * uNormalStrength;
    return normalize(vec3(dx, dy, 1.0));
}

void main() {
    vec4 texColor;
    if (uNativeHD > 0.5) {
        texColor = texture(uTexture, clampUv(vUv));
    } else if (uQualityMode == 0) {
        texColor = sampleModernHD(vUv);
    } else if (uQualityMode == 1) {
        texColor = sampleCrispHD(vUv);
    } else {
        texColor = texture(uTexture, clampUv(vUv));
    }

    if (texColor.a <= 0.01) discard;

    vec4 base = texColor * vColor;

    // Classic Retro or Unlit UI/HUD path
    if (uQualityMode == 2 || uLit < 0.5) {
        vec3 col = mix(base.rgb, uFlashColor.rgb, uFlashColor.a);
        // Subtle HDR boost for additive/emissive effects even on unlit layers
        col *= (1.0 + uEmissive);
        FragColor = vec4(col, base.a);
        return;
    }

    // Additive magic/fire/lightning path -> bright HDR glow
    if (uAdditive > 0.5) {
        vec3 glowCol = mix(base.rgb, uFlashColor.rgb, uFlashColor.a);
        glowCol *= (1.35 + uEmissive);
        FragColor = vec4(glowCol, base.a);
        return;
    }

    // --- Modern Dynamic 2.5D Lighting with Procedural Normals ---
    vec3 N = computeProceduralNormal(vUv);
    vec3 V = vec3(0.0, 0.0, 1.0);

    // Directional Sun/Moon diffuse + subtle specular sheen on armor/weapons
    vec3 sunDir = normalize(uSunDir);
    float NdotL = max(dot(N, sunDir), 0.0);
    // Half-Lambert wrap keeps dark sides richly readable like painted art
    float wrapDiffuse = NdotL * 0.65 + 0.35;
    vec3 lighting = uAmbientColor + uSunColor * wrapDiffuse;

    // Subtle metallic specular highlight on bright texels (armor, blades, water)
    vec3 H = normalize(sunDir + V);
    float spec = pow(max(dot(N, H), 0.0), 18.0) * smoothstep(0.45, 0.9, luma(base.rgb));
    lighting += uSunColor * spec * (uIsSprite > 0.5 ? 0.35 : 0.18);

    // Subtle Rim Light on characters/actors so they pop cinematically off backgrounds
    if (uIsSprite > 0.5) {
        vec2 px = 1.0 / uTexSize;
        float aUp = texture(uTexture, clampUv(vUv + vec2(0.0, -px.y * 1.5))).a;
        float rimMask = clamp(1.0 - aUp, 0.0, 1.0);
        lighting += uSunColor * rimMask * 0.42;
    }

    // Dynamic Point Lights (Campfires, Magic Spells, Fireballs, Impact Sparks, Bosses)
    for (int i = 0; i < uLightCount; i++) {
        vec2 lPos = uLightPosRadius[i].xy;
        float lRadius = uLightPosRadius[i].z;
        float lHeight = uLightPosRadius[i].w;
        vec3 lCol = uLightColorIntensity[i].rgb;
        float lInt = uLightColorIntensity[i].w;

        vec3 toLight = vec3(lPos - vScreenPos, lHeight);
        float dist = length(toLight.xy);
        if (dist < lRadius) {
            float att = 1.0 - (dist / lRadius);
            att = att * att; // smooth quadratic falloff
            vec3 L = normalize(toLight);
            float pDiff = max(dot(N, L), 0.0) * 0.7 + 0.3;
            lighting += lCol * (lInt * att * pDiff);
        }
    }

    // Slight vibrance/contrast boost for modern HDR presentation
    vec3 finalRgb = base.rgb * lighting;

    // Self-emissive glow for very bright warm pixels (fire/gold/magic accents)
    float hotMask = smoothstep(0.88, 1.0, max(base.r, max(base.g, base.b)));
    finalRgb += base.rgb * hotMask * uEmissive * 0.6;

    // GPU Hit-Flash (replaces pre-baked blink silhouettes)
    if (uFlashColor.a > 0.001) {
        finalRgb = mix(finalRgb, uFlashColor.rgb * 1.6, uFlashColor.a);
    }

    FragColor = vec4(finalRgb, base.a);
}
