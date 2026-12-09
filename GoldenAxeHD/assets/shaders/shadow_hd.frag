#version 330 core

in vec2 vUv;
in vec2 vWorldXZ;

out vec4 FragColor;

uniform sampler2D uSpriteTex;
uniform sampler2D uTerrainTex;
uniform vec2 uTerrainSize;
uniform vec4 uUvBounds;
uniform float uActorWy;
uniform float uShadowAlpha;
uniform float uUseTerrainMask;

void main() {
    vec2 clampedUv = clamp(vUv, uUvBounds.xy, uUvBounds.zw);
    float spriteAlpha = texture(uSpriteTex, clampedUv).a;
    if (spriteAlpha < 0.15) discard;

    float alpha = spriteAlpha * uShadowAlpha;

    if (uUseTerrainMask > 0.5 && uTerrainSize.x > 1.0 && uTerrainSize.y > 1.0) {
        vec2 tUv = vWorldXZ / uTerrainSize;
        if (tUv.x < 0.0 || tUv.x > 1.0 || tUv.y < 0.0 || tUv.y > 1.0) discard;

        // Decode bit-packed terrain RGBA pixel (R=high byte, G=mid byte, B=low byte)
        vec4 tCol = texture(uTerrainTex, tUv);
        int r = int(tCol.r * 255.0 + 0.5);
        int g = int(tCol.g * 255.0 + 0.5);
        int b = int(tCol.b * 255.0 + 0.5);

        // Bit 0x100000 -> r & 0x10 (floor shadow drawable)
        bool floorDrawable = ((r & 0x10) != 0);
        if (!floorDrawable) discard;

        // Lower 16 bits -> height = (g*256 + b) - 32768
        int terrainHeight = (g * 256 + b) - 32768;
        if (float(terrainHeight) < uActorWy - 18.0) discard;

        // Fade shadow gracefully when jumping high above terrain
        float heightDiff = max(0.0, float(terrainHeight) - uActorWy);
        alpha *= clamp(1.0 - heightDiff * 0.015, 0.25, 1.0);
    }

    // Cool-tinted deep shadow rather than muddy pure black
    FragColor = vec4(0.03, 0.02, 0.07, alpha);
}
