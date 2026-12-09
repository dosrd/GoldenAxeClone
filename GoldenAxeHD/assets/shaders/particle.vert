#version 330 core

layout (location = 0) in vec2 aPos;
layout (location = 1) in vec2 aUv;
layout (location = 2) in vec4 aColor;
layout (location = 3) in float aShape; // 0 = soft orb, 1 = spark streak, 2 = smoke/dust puff

uniform mat4 uProjection;
uniform vec2 uShakeOffset;

out vec2 vUv;
out vec4 vColor;
out float vShape;

void main() {
    vUv = aUv;
    vColor = aColor;
    vShape = aShape;
    gl_Position = uProjection * vec4(aPos + uShakeOffset, 0.0, 1.0);
}
