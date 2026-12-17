import * as THREE from 'three';

const PARS = /* glsl */ `#include <common>
uniform vec4 uEdgeGlow;`;

// The normal already carries the normal map here, so the light picks out muscle and plate, not just the outline.
const GLOW = /* glsl */ `#include <emissivemap_fragment>
{
    float edge = 1.0 - clamp( dot( normalize( vViewPosition ), normal ), 0.0, 1.0 );
    totalEmissiveRadiance += uEdgeGlow.rgb * ( uEdgeGlow.a + edge * edge * ( 0.6 + 2.6 * edge ) );
}`;

/**
 * A warning that burns along a big man's outline.
 *
 * Ordinary fighters show a wind-up or a hit by turning one colour all over. They are small and quick, so that
 * reads well. On a boss it hides everything he is made of, and he winds up before every blow. Here the colour
 * gathers at his edges and his skin, plate and cloth stay what they are. Whatever glows by itself (a lamp,
 * embers under burnt skin) goes on glowing, because the light is added to it instead of written over it.
 *
 * @param {THREE.Material[]} materials his own: the light is shared by all of them
 * @returns {THREE.Vector4} set it to (r, g, b, how much of that fills the rest of him); all zero is off
 */
export function edgeGlow(materials) {
    const glow = { value: new THREE.Vector4(0, 0, 0, 0) };
    for (const mat of new Set(materials)) {
        if (!mat.emissive) continue;
        const before = mat.onBeforeCompile;
        const key = mat.customProgramCacheKey();
        mat.onBeforeCompile = function (shader, renderer) {
            before.call(this, shader, renderer);
            shader.uniforms.uEdgeGlow = glow;
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', PARS)
                .replace('#include <emissivemap_fragment>', GLOW);
        };
        mat.customProgramCacheKey = () => `${key}|edgeGlow`;
    }
    return glow.value;
}
