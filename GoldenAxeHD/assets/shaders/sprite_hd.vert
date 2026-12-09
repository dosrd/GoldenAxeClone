#version 330 core

layout (location = 0) in vec2 aPos;
layout (location = 1) in vec2 aUv;
layout (location = 2) in vec4 aColor;
layout (location = 3) in vec4 aUvBounds; // minU, minV, maxU, maxV

uniform mat4 uProjection;
uniform vec2 uShakeOffset;

out vec2 vUv;
out vec4 vColor;
out vec4 vUvBounds;
out vec2 vScreenPos;

void main() {
    vec2 pos = aPos + uShakeOffset;
    vUv = aUv;
    vColor = aColor;
    vUvBounds = aUvBounds;
    vScreenPos = aPos;
    gl_Position = uProjection * vec4(pos, 0.0, 1.0);
}
