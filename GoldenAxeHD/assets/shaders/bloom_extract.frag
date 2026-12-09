#version 330 core

in vec2 vUv;
out vec4 FragColor;

uniform sampler2D uSceneTex;
uniform float uThreshold;

void main() {
    vec3 col = texture(uSceneTex, vUv).rgb;
    float brightness = max(col.r, max(col.g, col.b));
    float soft = clamp((brightness - uThreshold + 0.15) / 0.30, 0.0, 1.0);
    float contrib = max(brightness - uThreshold, 0.0) + soft * soft * 0.15;
    vec3 bright = (brightness > 0.0001) ? col * (contrib / brightness) : vec3(0.0);
    FragColor = vec4(bright, 1.0);
}
