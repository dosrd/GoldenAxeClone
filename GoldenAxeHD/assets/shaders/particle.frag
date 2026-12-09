#version 330 core

in vec2 vUv;
in vec4 vColor;
in float vShape;

out vec4 FragColor;

void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float alpha = 0.0;

    if (vShape < 0.5) {
        // Soft glowing orb / fire ember
        float d = length(p);
        alpha = exp(-d * d * 3.8) * smoothstep(1.0, 0.15, d);
    } else if (vShape < 1.5) {
        // Sharp diamond metallic spark / lightning glint
        float d = abs(p.x) * 1.15 + abs(p.y) * 1.15;
        float core = exp(-dot(p, p) * 6.0);
        alpha = clamp(smoothstep(1.0, 0.0, d) * 0.7 + core, 0.0, 1.0);
    } else {
        // Soft dust / mist / smoke cloud
        float d = length(p);
        alpha = smoothstep(1.0, 0.0, d);
        alpha = alpha * alpha * 0.65;
    }

    if (alpha <= 0.01) discard;
    FragColor = vec4(vColor.rgb, vColor.a * alpha);
}
